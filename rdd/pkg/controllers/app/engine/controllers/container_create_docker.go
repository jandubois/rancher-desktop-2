// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"
	"fmt"
	"net/netip"
	"slices"
	"strings"

	cerrdefs "github.com/containerd/errdefs"
	"github.com/distribution/reference"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/api/types/network"
	mobyclient "github.com/moby/moby/client"

	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
)

// createContainer creates the container that spec describes and starts it
// unless spec.State is created. It pulls a missing image first, unless the
// spec names the image by ID, because a registry can't serve a local ID.
func (w *dockerWatcher) createContainer(ctx context.Context, spec *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
	opts, err := dockerCreateOptions(spec)
	if err != nil {
		return "", err
	}
	result, err := w.cli.ContainerCreate(ctx, opts)
	if cerrdefs.IsNotFound(err) && isPullableReference(spec.Image) {
		var pull mobyclient.ImagePullResponse
		pull, err = w.cli.ImagePull(ctx, spec.Image, mobyclient.ImagePullOptions{})
		if err != nil {
			return "", fmt.Errorf("failed to pull image %q: %w", spec.Image, err)
		}
		if err := pull.Wait(ctx); err != nil {
			return "", fmt.Errorf("failed to pull image %q: %w", spec.Image, err)
		}
		result, err = w.cli.ContainerCreate(ctx, opts)
	}
	if err != nil {
		return "", err
	}
	if spec.State != containerCreateStateCreated {
		if _, err := w.cli.ContainerStart(ctx, result.ID, mobyclient.ContainerStartOptions{}); err != nil {
			return result.ID, fmt.Errorf("created container %s but failed to start it: %w", result.ID, err)
		}
	}
	return result.ID, nil
}

// isPullableReference reports whether image is a reference that a registry
// can serve, as opposed to a local image ID.
func isPullableReference(image string) bool {
	if strings.HasPrefix(image, "sha256:") {
		return false
	}
	_, err := reference.ParseNormalizedNamed(image)
	return err == nil
}

// dockerCreateOptions translates spec into the options of a Docker
// ContainerCreate call. Errors wrap [cerrdefs.ErrInvalidArgument].
func dockerCreateOptions(spec *containersv1alpha1.ContainerCreateRequestSpec) (mobyclient.ContainerCreateOptions, error) {
	if spec.Namespace != "" && spec.Namespace != containerNamespace {
		return mobyclient.ContainerCreateOptions{}, fmt.Errorf("%w: Docker has only the %q namespace, not %q",
			cerrdefs.ErrInvalidArgument, containerNamespace, spec.Namespace)
	}
	config := &container.Config{
		Image:  spec.Image,
		Cmd:    spec.Args,
		Labels: spec.Labels,
	}
	if spec.Path != "" {
		config.Entrypoint = []string{spec.Path}
	}
	for name, value := range spec.Env {
		config.Env = append(config.Env, name+"="+value)
	}
	slices.Sort(config.Env)

	hostConfig := &container.HostConfig{
		RestartPolicy: container.RestartPolicy{Name: container.RestartPolicyDisabled},
	}
	if spec.RestartPolicy != "" {
		hostConfig.RestartPolicy.Name = container.RestartPolicyMode(spec.RestartPolicy)
	}
	for _, p := range spec.Ports {
		port, err := network.ParsePort(p.Name)
		if err != nil {
			return mobyclient.ContainerCreateOptions{}, fmt.Errorf("%w: port %q: %w", cerrdefs.ErrInvalidArgument, p.Name, err)
		}
		if config.ExposedPorts == nil {
			config.ExposedPorts = network.PortSet{}
			hostConfig.PortBindings = network.PortMap{}
		}
		config.ExposedPorts[port] = struct{}{}
		for _, b := range p.Bindings {
			binding := network.PortBinding{HostPort: b.HostPort}
			// An empty host IP means every address.
			if b.HostIP != "" {
				addr, err := netip.ParseAddr(b.HostIP)
				if err != nil {
					return mobyclient.ContainerCreateOptions{}, fmt.Errorf("%w: host IP of port %q: %w",
						cerrdefs.ErrInvalidArgument, p.Name, err)
				}
				binding.HostIP = addr
			}
			hostConfig.PortBindings[port] = append(hostConfig.PortBindings[port], binding)
		}
	}
	for _, m := range spec.Mounts {
		hostConfig.Mounts = append(hostConfig.Mounts, mount.Mount{
			Type:     mount.TypeBind,
			Source:   m.Source,
			Target:   m.Target,
			ReadOnly: m.ReadOnly,
		})
	}
	return mobyclient.ContainerCreateOptions{
		Config:     config,
		HostConfig: hostConfig,
		Name:       spec.Name,
	}, nil
}
