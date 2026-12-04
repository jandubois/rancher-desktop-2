// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"errors"
	"testing"

	"golang.org/x/crypto/ssh"
	"gotest.tools/v3/assert"

	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
)

func TestNerdctlCreateArgs(t *testing.T) {
	prefix := func(ns string) []string {
		return []string{"sudo", "nerdctl", "--address", "/run/k3s/containerd/containerd.sock", "--namespace", ns, "create"}
	}
	tests := []struct {
		name string
		spec containersv1alpha1.ContainerCreateRequestSpec
		want []string
	}{
		{
			name: "minimal spec in the default namespace",
			spec: containersv1alpha1.ContainerCreateRequestSpec{Image: "nginx"},
			want: append(prefix("default"), "nginx"),
		},
		{
			name: "explicit namespace and name",
			spec: containersv1alpha1.ContainerCreateRequestSpec{Namespace: "k8s.io", Name: "web", Image: "nginx"},
			want: append(prefix("k8s.io"), "--name", "web", "nginx"),
		},
		{
			name: "ports",
			spec: containersv1alpha1.ContainerCreateRequestSpec{
				Image: "nginx",
				Ports: []containersv1alpha1.ContainerPort{
					{Name: "80/tcp", Bindings: []containersv1alpha1.ContainerPortBinding{
						{HostIP: "127.0.0.1", HostPort: "8080"},
						{HostIP: "::1", HostPort: "8080"},
						{HostPort: "8081"},
						{HostIP: "127.0.0.1"},
						{},
					}},
					{Name: "53/udp", Bindings: []containersv1alpha1.ContainerPortBinding{{HostPort: "5353"}}},
					{Name: "9000/tcp"},
				},
			},
			want: append(prefix("default"),
				"-p", "127.0.0.1:8080:80/tcp",
				"-p", "[::1]:8080:80/tcp",
				"-p", "8081:80/tcp",
				"-p", "127.0.0.1::80/tcp",
				"-p", "80/tcp",
				"-p", "5353:53/udp",
				"nginx"),
		},
		{
			name: "env and labels sorted",
			spec: containersv1alpha1.ContainerCreateRequestSpec{
				Image:  "nginx",
				Env:    map[string]string{"B": "2", "A": "1=x"},
				Labels: map[string]string{"z": "last", "a": "first"},
			},
			want: append(prefix("default"), "-e", "A=1=x", "-e", "B=2", "--label", "a=first", "--label", "z=last", "nginx"),
		},
		{
			name: "mounts",
			spec: containersv1alpha1.ContainerCreateRequestSpec{
				Image: "nginx",
				Mounts: []containersv1alpha1.ContainerMount{
					{Source: "/src/ro", Target: "/ro", ReadOnly: true},
					{Source: "/src/rw", Target: "/rw"},
				},
			},
			want: append(prefix("default"),
				"--mount", "type=bind,source=/src/ro,target=/ro,readonly",
				"--mount", "type=bind,source=/src/rw,target=/rw",
				"nginx"),
		},
		{
			name: "restart policy",
			spec: containersv1alpha1.ContainerCreateRequestSpec{Image: "nginx", RestartPolicy: "always"},
			want: append(prefix("default"), "--restart", "always", "nginx"),
		},
		{
			name: "entrypoint and args starting with a dash",
			spec: containersv1alpha1.ContainerCreateRequestSpec{Image: "busybox", Path: "/bin/sh", Args: []string{"-c", "sleep inf"}},
			want: append(prefix("default"), "--entrypoint", "/bin/sh", "busybox", "-c", "sleep inf"),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.DeepEqual(t, nerdctlCreateArgs(&tt.spec), tt.want)
		})
	}
}

func TestNerdctlError(t *testing.T) {
	exitErr := &ssh.ExitError{}
	fatal := `time="2026-12-01T07:30:34Z" level=fatal msg="failed to resolve reference \"registry.example.invalid/does-not-exist:missing-tag\": failed to do request: Head \"https://registry.example.invalid/v2/does-not-exist/manifests/missing-tag\": dial tcp: lookup registry.example.invalid on 127.0.0.53:53: no such host"`
	info := `time="2026-12-01T07:30:34Z" level=info msg="fetch failed" error="failed to do request" host=registry.example.invalid`
	tests := []struct {
		name   string
		err    error
		stderr string
		want   string
	}{
		{
			name:   "fatal line",
			err:    exitErr,
			stderr: fatal + "\n",
			want:   `failed to resolve reference "registry.example.invalid/does-not-exist:missing-tag": failed to do request: Head "https://registry.example.invalid/v2/does-not-exist/manifests/missing-tag": dial tcp: lookup registry.example.invalid on 127.0.0.53:53: no such host`,
		},
		{
			name:   "info line before the fatal line",
			err:    exitErr,
			stderr: info + "\n" + `time="2026-12-01T07:30:34Z" level=fatal msg="name \"web\" is already used"` + "\n\n",
			want:   `name "web" is already used`,
		},
		{
			name:   "unquoted msg",
			err:    exitErr,
			stderr: `time="2026-12-01T07:30:34Z" level=fatal msg=failed`,
			want:   "failed",
		},
		{
			name:   "line without msg",
			err:    exitErr,
			stderr: "sudo: nerdctl: command not found\n",
			want:   "sudo: nerdctl: command not found",
		},
		{
			name: "empty stderr",
			err:  exitErr,
			want: "nerdctl failed: " + exitErr.Error(),
		},
		{
			name:   "not an exit error",
			err:    errors.New("dial failed"),
			stderr: fatal,
			want:   "failed to run nerdctl: dial failed",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Error(t, nerdctlError(tt.err, []byte(tt.stderr)), tt.want)
		})
	}
}
