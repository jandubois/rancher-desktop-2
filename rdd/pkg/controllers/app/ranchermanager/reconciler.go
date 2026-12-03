// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Masterminds/semver/v3"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/builder"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/handler"
	logf "sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/predicate"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/app/guestclient"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/app/predicates"
)

const (
	appName = "app"

	// requeueIdle is the wait between passes while nothing is in progress.
	requeueIdle = 30 * time.Second

	// fetchMessagePrefix starts the status message that reports a chart index
	// that rdd could not download or parse. rdd keeps the status across
	// restarts, so a pass after a restart recognizes the message by this
	// prefix.
	fetchMessagePrefix = "Cannot get the list of Rancher Manager releases: "
)

// editionReleases holds the releases from the last chart index of an
// edition that rdd downloaded and parsed, and when it downloaded that index.
type editionReleases struct {
	releases  []chartRelease
	fetchedAt time.Time
}

// Reconciler creates the RancherManager singleton and reports in its status
// the App's Kubernetes version and the Rancher Manager releases of each
// edition.
type Reconciler struct {
	client.Client

	// fetchIndex downloads the chart index at a URL. RegisterWithManager
	// sets it to fetchIndexOverHTTP; tests replace it.
	fetchIndex func(ctx context.Context, url string) ([]byte, error)

	// K3sConfigPath is the path of the App's k3s kubeconfig, k3s.yaml.
	K3sConfigPath string

	// lookupHostAddress returns the host's address. Rancher's sslip.io
	// hostname contains it.
	// RegisterWithManager sets it to primaryHostAddress; tests replace it.
	lookupHostAddress func(ctx context.Context) (string, error)

	// pingRancher returns nil when Rancher answers at its URL.
	// RegisterWithManager sets it to pingRancherOverHTTPS; tests replace it.
	pingRancher func(ctx context.Context, url string) error

	// createSingleton is true on the OSes where Rancher Manager can
	// provision clusters, so the reconciler creates the singleton there.
	createSingleton bool

	// Reconcile never runs concurrently with itself, because
	// MaxConcurrentReconciles keeps its default of 1. So the fields below
	// don't need a lock.

	// indexes holds, for each edition, the releases from the last chart index
	// that rdd downloaded and parsed.
	indexes map[appv1alpha1.RancherManagerEdition]editionReleases

	// guest holds the clients of the App's k3s cluster; connectGuest creates
	// it.
	guest *guestclient.Guest
}

// Reconcile creates the RancherManager singleton when it is missing, then
// writes the App's Kubernetes version and the Rancher Manager releases into
// its status. While the App runs with Kubernetes ready, it also moves an
// install or an uninstall forward.
func (r *Reconciler) Reconcile(ctx context.Context, _ ctrl.Request) (ctrl.Result, error) {
	log := logf.FromContext(ctx)

	var app appv1alpha1.App
	if err := r.Get(ctx, client.ObjectKey{Name: appName}, &app); err != nil {
		return ctrl.Result{}, client.IgnoreNotFound(err)
	}

	var manager appv1alpha1.RancherManager
	if err := r.Get(ctx, client.ObjectKey{Name: appv1alpha1.RancherManagerName}, &manager); err != nil {
		if !apierrors.IsNotFound(err) {
			return ctrl.Result{}, err
		}
		if !r.createSingleton {
			return ctrl.Result{}, nil
		}
		manager = appv1alpha1.RancherManager{
			ObjectMeta: metav1.ObjectMeta{Name: appv1alpha1.RancherManagerName},
			Spec:       appv1alpha1.RancherManagerSpec{Installed: false},
		}
		if err := r.Create(ctx, &manager); err != nil {
			return ctrl.Result{}, fmt.Errorf("create RancherManager: %w", err)
		}
		log.Info("Created the RancherManager singleton")
	}

	patch := client.MergeFrom(manager.DeepCopy())
	status := &manager.Status
	if status.Phase == "" {
		status.Phase = appv1alpha1.RancherManagerPhaseNotInstalled
	}
	status.KubernetesVersion = strings.TrimPrefix(app.Spec.Kubernetes.Version, "v")
	if !manager.Spec.Installed && strings.HasPrefix(status.Message, installRefusedPrefix) {
		status.Message = ""
	}

	fetchErr := r.refreshIndexes(ctx)
	var kubeVersion *semver.Version
	if status.KubernetesVersion != "" {
		var err error
		if kubeVersion, err = semver.NewVersion(status.KubernetesVersion); err != nil {
			log.V(1).Info("Cannot parse the App's Kubernetes version", "version", status.KubernetesVersion, "err", err)
		}
	}
	var versions []appv1alpha1.RancherManagerVersion
	for _, index := range editionIndexes {
		versions = append(versions, listVersions(index.edition, r.indexes[index.edition].releases, kubeVersion)...)
	}
	// A failed download keeps the releases of the last successful one, so
	// the GUI hears about the failure only while it has nothing to show.
	switch {
	case fetchErr != nil && len(versions) == 0:
		status.Message = fetchMessagePrefix + fetchErr.Error()
	case strings.HasPrefix(status.Message, fetchMessagePrefix):
		status.Message = ""
	}
	if fetchErr != nil {
		log.V(1).Info("Cannot get a Rancher Manager chart index", "err", fetchErr)
	}
	status.Versions = versions

	result := ctrl.Result{RequeueAfter: requeueIdle}
	if appReady(&app) && r.reconcileLifecycle(ctx, &manager, kubeVersion) {
		result.RequeueAfter = requeueBusy
	}

	if err := r.Status().Patch(ctx, &manager, patch); err != nil {
		return ctrl.Result{}, fmt.Errorf("update RancherManager status: %w", err)
	}
	return result, nil
}

// reconcileLifecycle moves an install or an uninstall forward, and reports
// whether the next pass should come soon. When spec.installed turns false
// during or after an install, an uninstall starts. The uninstall runs to the
// end even when spec.installed turns true again, and the install starts
// once the uninstall is done. While Rancher Manager is installed or
// uninstalling, it also lists the managed clusters in the status. While
// Rancher Manager is installing or installed, it checks the host's address.
// While Rancher Manager isn't installed, it checks whether someone else
// installed Rancher, and it doesn't start an install over that Rancher.
func (r *Reconciler) reconcileLifecycle(ctx context.Context, manager *appv1alpha1.RancherManager, kubeVersion *semver.Version) bool {
	status := &manager.Status
	if !manager.Spec.Installed && (status.Phase == appv1alpha1.RancherManagerPhaseInstalling || status.Phase == appv1alpha1.RancherManagerPhaseInstalled) {
		status.Phase = appv1alpha1.RancherManagerPhaseUninstalling
		logf.FromContext(ctx).Info("Uninstalling Rancher Manager")
	}
	var owner rancherOwner
	var ownerErr error
	if status.Phase == appv1alpha1.RancherManagerPhaseNotInstalled {
		owner, ownerErr = r.checkInstalledElsewhere(ctx, manager)
	}
	var busy bool
	switch {
	case status.Phase == appv1alpha1.RancherManagerPhaseUninstalling:
		busy = r.reconcileUninstall(ctx, manager)
	case manager.Spec.Installed:
		busy = r.reconcileInstall(ctx, manager, kubeVersion, owner, ownerErr)
	}
	if status.Phase != appv1alpha1.RancherManagerPhaseNotInstalled {
		apimeta.RemoveStatusCondition(&status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere)
	}
	if status.Phase == appv1alpha1.RancherManagerPhaseInstalling || status.Phase == appv1alpha1.RancherManagerPhaseInstalled {
		r.checkHostAddress(ctx, manager)
	}
	if status.Phase == appv1alpha1.RancherManagerPhaseInstalled || status.Phase == appv1alpha1.RancherManagerPhaseUninstalling {
		r.refreshManagedClusters(ctx, status)
	}
	return busy
}

// refreshIndexes downloads the chart index of each edition whose last
// download is older than indexMaxAge, or that hasn't been downloaded yet. An
// edition whose download or parsing fails keeps its earlier releases and is
// tried again on the next pass.
func (r *Reconciler) refreshIndexes(ctx context.Context) error {
	if r.indexes == nil {
		r.indexes = map[appv1alpha1.RancherManagerEdition]editionReleases{}
	}
	var errs []error
	for _, index := range editionIndexes {
		if cached, ok := r.indexes[index.edition]; ok && time.Since(cached.fetchedAt) < indexMaxAge {
			continue
		}
		data, err := r.fetchIndex(ctx, index.url)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", index.edition, err))
			continue
		}
		releases, err := parseIndex(data)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", index.edition, err))
			continue
		}
		r.indexes[index.edition] = editionReleases{releases: releases, fetchedAt: time.Now()}
	}
	return errors.Join(errs...)
}

// SetupWithManager registers the reconciler with the manager.
func (r *Reconciler) SetupWithManager(mgr ctrl.Manager) error {
	toApp := handler.EnqueueRequestsFromMapFunc(func(context.Context, client.Object) []reconcile.Request {
		return []reconcile.Request{{NamespacedName: types.NamespacedName{Name: appName}}}
	})
	return ctrl.NewControllerManagedBy(mgr).
		// A spec change can change the App's Kubernetes version, and the
		// install waits for the App's Running and KubernetesReady conditions.
		For(&appv1alpha1.App{}, builder.WithPredicates(
			predicates.WatchEventLogger("rancher-manager-reconciler"),
			predicates.AppSpecOrReadinessChanged())).
		// A spec change or the singleton's deletion starts a pass. The
		// reconciler's own status writes don't.
		Watches(&appv1alpha1.RancherManager{}, toApp,
			builder.WithPredicates(predicate.GenerationChangedPredicate{})).
		Named("rancher-manager-reconciler").
		Complete(r)
}
