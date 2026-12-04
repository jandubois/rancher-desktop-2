// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"

	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/terminal"
)

// shellSessions reports whether a terminal session exists for a key.
type shellSessions interface {
	Has(key string) bool
}

// containerShellSessionReconciler sets a Container's status.shellSessionOpen
// to whether the exec endpoint holds a session for it. The endpoint keys its
// sessions by the mirror name in AppNamespace.
type containerShellSessionReconciler struct {
	client.Client
	sessions shellSessions
}

// setupContainerShellSessionReconciler registers the reconciler with a
// controller that runs for each change to a Container, and also whenever a
// session in shells starts or ends.
func setupContainerShellSessionReconciler(mgr ctrl.Manager, shells *terminal.Registry) error {
	r := &containerShellSessionReconciler{Client: mgr.GetClient(), sessions: shells}
	request := func(key string) reconcile.Request {
		return reconcile.Request{NamespacedName: types.NamespacedName{Namespace: appv1alpha1.AppNamespace, Name: key}}
	}
	return ctrl.NewControllerManagedBy(mgr).
		Named("container-shell-session").
		For(&containersv1alpha1.Container{}).
		WatchesRawSource(shells.Source(request)).
		Complete(r)
}

func (r *containerShellSessionReconciler) Reconcile(ctx context.Context, req reconcile.Request) (reconcile.Result, error) {
	var c containersv1alpha1.Container
	if err := r.Get(ctx, req.NamespacedName, &c); err != nil {
		return reconcile.Result{}, client.IgnoreNotFound(err)
	}
	open := c.Namespace == appv1alpha1.AppNamespace && r.sessions.Has(c.Name)
	if c.Status.ShellSessionOpen == open {
		return reconcile.Result{}, nil
	}
	patch := client.MergeFrom(c.DeepCopy())
	c.Status.ShellSessionOpen = open
	if err := r.Status().Patch(ctx, &c, patch); err != nil {
		return reconcile.Result{}, client.IgnoreNotFound(err)
	}
	ctrl.LoggerFrom(ctx).V(1).Info("Updated shell session status", "shellSessionOpen", open)
	return reconcile.Result{}, nil
}
