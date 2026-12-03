// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package ranchermanager registers the RancherManager controller, which
// maintains the cluster-scoped RancherManager singleton and lists the Rancher
// Manager releases in its status.
package ranchermanager

import (
	"context"
	_ "embed"
	"runtime"

	ctrl "sigs.k8s.io/controller-runtime"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/base"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
)

// Every OS registers the controller, so that the CRD exists and the GUI can
// watch it everywhere.
func init() {
	base.RegisterController(&controller{})
}

// ControllerName is the name of this controller.
const ControllerName = "rancher-manager"

// APIGroup is the API group this controller belongs to. It is the App
// controller's group, so the CRD is installed wherever the App is.
const APIGroup = "app"

//go:embed crd.yaml
var rancherManagerCRD string

type controller struct{}

var _ base.Controller = &controller{}

func (c *controller) GetName() string     { return ControllerName }
func (c *controller) GetAPIGroup() string { return APIGroup }
func (c *controller) GetCRDData() string  { return rancherManagerCRD }

// RegisterWithManager registers the CRD scheme and the RancherManager
// reconciler.
func (c *controller) RegisterWithManager(_ context.Context, mgr ctrl.Manager) error {
	if err := appv1alpha1.AddToScheme(mgr.GetScheme()); err != nil {
		return err
	}
	// The uninstall reads the node VMs that the capi controller created.
	if err := limav1alpha1.AddToScheme(mgr.GetScheme()); err != nil {
		return err
	}
	return (&Reconciler{
		Client:            mgr.GetClient(),
		fetchIndex:        fetchIndexOverHTTP,
		K3sConfigPath:     instance.K3sConfig(),
		lookupHostAddress: primaryHostAddress,
		pingRancher:       pingRancherOverHTTPS,
		// Rancher Manager provisions clusters on node VMs through the capi
		// controller, which only macOS registers.
		createSingleton: runtime.GOOS == "darwin",
	}).SetupWithManager(mgr)
}
