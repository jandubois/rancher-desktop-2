// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package guestclient connects rdd's controllers to the App's k3s cluster.
package guestclient

import (
	"bytes"
	"fmt"
	"os"
	"time"

	apiextensionsv1client "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset/typed/apiextensions/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/tools/clientcmd"
	"sigs.k8s.io/controller-runtime/pkg/client"
)

// Guest holds the clients of the guest cluster that a kubeconfig file
// describes. It is not safe for concurrent use.
type Guest struct {
	kubeConfigPath string
	scheme         *runtime.Scheme
	timeout        time.Duration

	// kubeConfig is the kubeconfig content that the clients were built
	// from.
	kubeConfig []byte
	crds       apiextensionsv1client.CustomResourceDefinitionInterface
	discovery  discovery.DiscoveryInterface
	client     client.Client
}

// New returns a Guest that reads its kubeconfig from kubeConfigPath. Its
// client knows the types in scheme, and each of its requests times out after
// timeout.
func New(kubeConfigPath string, scheme *runtime.Scheme, timeout time.Duration) *Guest {
	return &Guest{kubeConfigPath: kubeConfigPath, scheme: scheme, timeout: timeout}
}

// Connect builds new clients whenever the kubeconfig file changes, for
// example when turning Kubernetes off and on again moves k3s to another
// port. It reports whether it built new clients.
func (g *Guest) Connect() (bool, error) {
	data, err := os.ReadFile(g.kubeConfigPath)
	if err != nil {
		return false, fmt.Errorf("read guest kubeconfig: %w", err)
	}
	if g.crds != nil && bytes.Equal(data, g.kubeConfig) {
		return false, nil
	}
	cfg, err := clientcmd.RESTConfigFromKubeConfig(data)
	if err != nil {
		return false, fmt.Errorf("parse guest kubeconfig: %w", err)
	}
	cfg.Timeout = g.timeout
	// Turn off client-go's client-side rate limit, which holds back bursts
	// of requests, such as a list of every kind in the cluster. The guest's
	// API server limits its clients with API Priority and Fairness instead.
	cfg.QPS = -1
	clientset, err := apiextensionsv1client.NewForConfig(cfg)
	if err != nil {
		return false, fmt.Errorf("create guest CRD client: %w", err)
	}
	discoveryClient, err := discovery.NewDiscoveryClientForConfig(cfg)
	if err != nil {
		return false, fmt.Errorf("create guest discovery client: %w", err)
	}
	guestClient, err := client.New(cfg, client.Options{Scheme: g.scheme})
	if err != nil {
		return false, fmt.Errorf("create guest client: %w", err)
	}
	g.kubeConfig = data
	g.crds = clientset.CustomResourceDefinitions()
	g.discovery = discoveryClient
	g.client = guestClient
	return true, nil
}

// Client returns the client that Connect built last. It reads straight from
// the guest's API server. A cached client would keep copies of guest objects
// in rdd, and its watches would have to start and stop with the guest
// cluster.
func (g *Guest) Client() client.Client {
	return g.client
}

// CRDs returns the client of the guest cluster's CRDs that Connect built
// last.
func (g *Guest) CRDs() apiextensionsv1client.CustomResourceDefinitionInterface {
	return g.crds
}

// Discovery returns the client of the guest cluster's API discovery that
// Connect built last.
func (g *Guest) Discovery() discovery.DiscoveryInterface {
	return g.discovery
}
