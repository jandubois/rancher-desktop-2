// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limavm

import (
	"context"
	"strings"

	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/terminal"
)

// shellSessions reports whether a terminal session exists for a key.
type shellSessions interface {
	Has(key string) bool
}

// shellSessionReconciler sets a LimaVM's status.shellSessionOpen to whether
// the shell endpoint holds a session for it. The endpoint keys its sessions
// by namespace/name.
type shellSessionReconciler struct {
	client.Client
	sessions shellSessions
}

// setupLimaVMShellSessionReconciler registers the reconciler with a
// controller that runs for each change to a LimaVM, and also whenever a
// session in shells starts or ends.
func setupLimaVMShellSessionReconciler(mgr ctrl.Manager, shells *terminal.Registry) error {
	r := &shellSessionReconciler{Client: mgr.GetClient(), sessions: shells}
	request := func(key string) reconcile.Request {
		namespace, name, _ := strings.Cut(key, "/")
		return reconcile.Request{NamespacedName: types.NamespacedName{Namespace: namespace, Name: name}}
	}
	return ctrl.NewControllerManagedBy(mgr).
		Named("limavm-shell-session").
		For(&v1alpha1.LimaVM{}).
		WatchesRawSource(shells.Source(request)).
		Complete(r)
}

func (r *shellSessionReconciler) Reconcile(ctx context.Context, req reconcile.Request) (reconcile.Result, error) {
	var vm v1alpha1.LimaVM
	if err := r.Get(ctx, req.NamespacedName, &vm); err != nil {
		return reconcile.Result{}, client.IgnoreNotFound(err)
	}
	open := r.sessions.Has(vm.Namespace + "/" + vm.Name)
	if vm.Status.ShellSessionOpen == open {
		return reconcile.Result{}, nil
	}
	patch := client.MergeFrom(vm.DeepCopy())
	vm.Status.ShellSessionOpen = open
	if err := r.Status().Patch(ctx, &vm, patch); err != nil {
		return reconcile.Result{}, client.IgnoreNotFound(err)
	}
	ctrl.LoggerFrom(ctx).V(1).Info("Updated shell session status", "shellSessionOpen", open)
	return reconcile.Result{}, nil
}
