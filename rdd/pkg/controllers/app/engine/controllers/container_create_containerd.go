// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"maps"
	"net"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/crypto/ssh"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/guestexec"
)

// createContainer creates the container that spec describes and starts it
// unless spec.State is created. It runs nerdctl in the App's VM, because
// nerdctl reserves the container name, sets up the container's network and
// writes the restart policy labels. nerdctl also pulls a missing image
// itself.
func (w *containerdWatcher) createContainer(ctx context.Context, spec *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
	stdout, stderr, err := guestexec.Run(ctx, appv1alpha1.AppLimaVMName, nerdctlCreateArgs(spec)...)
	if err != nil {
		return "", nerdctlError(err, stderr)
	}
	id := strings.TrimSpace(string(stdout))
	if id == "" {
		return "", errors.New("nerdctl create didn't print a container ID")
	}
	if spec.State != containerCreateStateCreated {
		argv := append(nerdctlArgs(nerdctlNamespace(spec)), "start", id)
		if _, stderr, err := guestexec.Run(ctx, appv1alpha1.AppLimaVMName, argv...); err != nil {
			return id, fmt.Errorf("created container %s but failed to start it: %w", id, nerdctlError(err, stderr))
		}
	}
	return id, nil
}

// nerdctlNamespace returns the containerd namespace that spec creates its
// container in.
func nerdctlNamespace(spec *containersv1alpha1.ContainerCreateRequestSpec) string {
	if spec.Namespace == "" {
		return "default"
	}
	return spec.Namespace
}

// nerdctlCreateArgs returns the argv of the `nerdctl create` command that
// creates the container that spec describes. nerdctl stops parsing flags at
// the image, so spec.Args reach the container even when they start with "-".
func nerdctlCreateArgs(spec *containersv1alpha1.ContainerCreateRequestSpec) []string {
	argv := append(nerdctlArgs(nerdctlNamespace(spec)), "create")
	if spec.Name != "" {
		argv = append(argv, "--name", spec.Name)
	}
	// nerdctl can't expose a port without publishing it, so a port without
	// bindings doesn't add a flag.
	for _, p := range spec.Ports {
		for _, b := range p.Bindings {
			publish := p.Name
			// nerdctl takes an IPv6 host IP only in brackets, and allocates
			// a host port when the host port is empty.
			if b.HostIP != "" {
				publish = net.JoinHostPort(b.HostIP, b.HostPort) + ":" + p.Name
			} else if b.HostPort != "" {
				publish = b.HostPort + ":" + p.Name
			}
			argv = append(argv, "-p", publish)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(spec.Env)) {
		argv = append(argv, "-e", name+"="+spec.Env[name])
	}
	for _, m := range spec.Mounts {
		mount := "type=bind,source=" + m.Source + ",target=" + m.Target
		if m.ReadOnly {
			mount += ",readonly"
		}
		argv = append(argv, "--mount", mount)
	}
	if spec.RestartPolicy != "" {
		argv = append(argv, "--restart", string(spec.RestartPolicy))
	}
	if spec.Path != "" {
		argv = append(argv, "--entrypoint", spec.Path)
	}
	for _, key := range slices.Sorted(maps.Keys(spec.Labels)) {
		argv = append(argv, "--label", key+"="+spec.Labels[key])
	}
	argv = append(argv, spec.Image)
	return append(argv, spec.Args...)
}

// nerdctlMsgPattern matches the msg field of a logrus text line. logrus quotes
// the value Go-style unless it is a single plain word.
var nerdctlMsgPattern = regexp.MustCompile(`\bmsg=("(?:[^"\\]|\\.)*"|[^\s"]+)`)

// nerdctlError returns the error to report for a nerdctl run that failed
// with err. When nerdctl exits with a nonzero status, it logs its fatal error
// as the last line on stderr. The returned message is that line's msg field,
// or the whole line when it has no msg field.
func nerdctlError(err error, stderr []byte) error {
	var exitErr *ssh.ExitError
	if !errors.As(err, &exitErr) {
		return fmt.Errorf("failed to run nerdctl: %w", err)
	}
	lines := strings.Split(string(bytes.TrimSpace(stderr)), "\n")
	line := strings.TrimSpace(lines[len(lines)-1])
	if line == "" {
		return fmt.Errorf("nerdctl failed: %w", err)
	}
	if match := nerdctlMsgPattern.FindStringSubmatch(line); match != nil {
		if !strings.HasPrefix(match[1], `"`) {
			return errors.New(match[1])
		}
		if msg, err := strconv.Unquote(match[1]); err == nil {
			return errors.New(msg)
		}
	}
	return errors.New(line)
}
