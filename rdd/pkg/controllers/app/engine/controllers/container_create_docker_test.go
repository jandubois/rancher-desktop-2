// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"net/netip"
	"testing"

	cerrdefs "github.com/containerd/errdefs"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/api/types/network"
	"gotest.tools/v3/assert"

	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
)

func TestDockerCreateOptions(t *testing.T) {
	spec := &containersv1alpha1.ContainerCreateRequestSpec{
		Name:      "web",
		Namespace: "moby",
		Path:      "/bin/sh",
		Args:      []string{"-c", "sleep inf"},
		Image:     "nginx",
		Ports: []containersv1alpha1.ContainerPort{{
			Name: "80/tcp",
			Bindings: []containersv1alpha1.ContainerPortBinding{
				{HostIP: "127.0.0.1", HostPort: "8080"},
				{HostIP: "", HostPort: "8081"},
			},
		}},
		Labels:        map[string]string{"a": "b"},
		Env:           map[string]string{"B": "2", "A": "1"},
		Mounts:        []containersv1alpha1.ContainerMount{{Source: "/home/user/data", Target: "/data", ReadOnly: true}},
		RestartPolicy: "unless-stopped",
	}

	opts, err := dockerCreateOptions(spec)
	assert.NilError(t, err)

	port := network.MustParsePort("80/tcp")
	assert.Equal(t, opts.Name, "web")
	assert.DeepEqual(t, opts.Config, &container.Config{
		Image:        "nginx",
		Cmd:          []string{"-c", "sleep inf"},
		Entrypoint:   []string{"/bin/sh"},
		Env:          []string{"A=1", "B=2"},
		Labels:       map[string]string{"a": "b"},
		ExposedPorts: network.PortSet{port: {}},
	})
	// go-cmp can't compare netip.Addr, so compare the bindings one by one.
	bindings := opts.HostConfig.PortBindings[port]
	assert.Equal(t, len(opts.HostConfig.PortBindings), 1)
	assert.Equal(t, len(bindings), 2)
	assert.Equal(t, bindings[0], network.PortBinding{HostIP: netip.MustParseAddr("127.0.0.1"), HostPort: "8080"})
	assert.Equal(t, bindings[1], network.PortBinding{HostPort: "8081"})
	assert.DeepEqual(t, opts.HostConfig.Mounts, []mount.Mount{
		{Type: mount.TypeBind, Source: "/home/user/data", Target: "/data", ReadOnly: true},
	})
	assert.Equal(t, opts.HostConfig.RestartPolicy.Name, container.RestartPolicyUnlessStopped)
}

func TestDockerCreateOptionsDefaults(t *testing.T) {
	opts, err := dockerCreateOptions(&containersv1alpha1.ContainerCreateRequestSpec{Image: "nginx"})
	assert.NilError(t, err)
	assert.DeepEqual(t, opts.Config, &container.Config{Image: "nginx"})
	assert.Equal(t, opts.HostConfig.RestartPolicy.Name, container.RestartPolicyDisabled)
	assert.Assert(t, opts.HostConfig.PortBindings == nil)
}

func TestDockerCreateOptionsInvalid(t *testing.T) {
	tests := []struct {
		name string
		spec containersv1alpha1.ContainerCreateRequestSpec
	}{
		{"other namespace", containersv1alpha1.ContainerCreateRequestSpec{Namespace: "k8s.io"}},
		{"bad port", containersv1alpha1.ContainerCreateRequestSpec{
			Ports: []containersv1alpha1.ContainerPort{{Name: "eighty/tcp"}},
		}},
		{"bad host IP", containersv1alpha1.ContainerCreateRequestSpec{
			Ports: []containersv1alpha1.ContainerPort{{
				Name:     "80/tcp",
				Bindings: []containersv1alpha1.ContainerPortBinding{{HostIP: "localhost", HostPort: "80"}},
			}},
		}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := dockerCreateOptions(&tc.spec)
			assert.Assert(t, cerrdefs.IsInvalidArgument(err), "got %v", err)
		})
	}
}

func TestIsPullableReference(t *testing.T) {
	assert.Assert(t, isPullableReference("busybox"))
	assert.Assert(t, isPullableReference("registry.suse.com/bci/bci-nano:latest"))
	assert.Assert(t, !isPullableReference("sha256:999adf320e40662dc96119a14f07459af9959a081d10ccab7c405257030ab96b"))
	assert.Assert(t, !isPullableReference("Not A Reference"))
}
