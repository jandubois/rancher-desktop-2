// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	capiv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/capi/v1alpha1"
)

const (
	// managedClustersNamespace holds the provisioning Clusters of the
	// clusters that Rancher Manager provisions, and their Cluster API
	// objects.
	managedClustersNamespace = "fleet-default"

	// clusterNameLabel is Cluster API's label that names the Cluster that a
	// machine belongs to.
	clusterNameLabel = "cluster.x-k8s.io/cluster-name"
)

// Kinds that rdd uses in the guest cluster as unstructured objects, because
// guestScheme doesn't register Go types for them.
var (
	provisioningClusterGVK = schema.GroupVersionKind{Group: "provisioning.cattle.io", Version: "v1", Kind: "Cluster"}
	limaMachineGVK         = schema.GroupVersionKind{Group: "infrastructure.cluster.x-k8s.io", Version: "v1alpha1", Kind: "LimaMachine"}

	// certManagerUserGVKs are the cert-manager kinds whose objects keep the
	// cert-manager that rdd installed.
	certManagerUserGVKs = []schema.GroupVersionKind{
		{Group: "cert-manager.io", Version: "v1", Kind: "Certificate"},
		{Group: "cert-manager.io", Version: "v1", Kind: "Issuer"},
		{Group: "cert-manager.io", Version: "v1", Kind: "ClusterIssuer"},
	}
)

// removeFinalizersPatch clears an object's finalizers, so that its deletion
// finishes without the controller that added them.
var removeFinalizersPatch = client.RawPatch(types.MergePatchType, []byte(`{"metadata":{"finalizers":null}}`))

// reconcileUninstall moves an uninstall forward, and reports whether the next
// pass should come soon. Once every step is done, the phase is NotInstalled;
// when spec.installed turned true meanwhile, the next pass starts the
// install.
func (r *Reconciler) reconcileUninstall(ctx context.Context, manager *appv1alpha1.RancherManager) bool {
	log := logf.FromContext(ctx)
	status := &manager.Status

	step, err := r.runUninstallSteps(ctx, status)
	if err != nil && !errors.Is(err, errWaiting) {
		log.V(1).Info("Cannot finish a Rancher Manager uninstall step", "step", step, "err", err)
	}
	if step != "" {
		status.Step = step
		apimeta.SetStatusCondition(&status.Conditions, metav1.Condition{
			Type:               appv1alpha1.RancherManagerConditionReady,
			Status:             metav1.ConditionFalse,
			Reason:             step,
			Message:            "Uninstall step " + step + " isn't done",
			ObservedGeneration: manager.Generation,
		})
		return true
	}
	finishUninstall(status)
	log.Info("Uninstalled Rancher Manager")
	return manager.Spec.Installed
}

// finishUninstall moves the phase to NotInstalled and clears what described
// the installed Rancher Manager. The cert-manager source stays only when rdd
// kept its cert-manager.
func finishUninstall(status *appv1alpha1.RancherManagerStatus) {
	status.Phase = appv1alpha1.RancherManagerPhaseNotInstalled
	status.Step = ""
	status.URL = ""
	status.HostAddress = ""
	status.CurrentHostAddress = ""
	status.BootstrapPassword = ""
	status.ManagedClusters = nil
	if len(status.CertManager.KeptFor) == 0 {
		status.CertManager.Source = ""
	}
	if strings.HasPrefix(status.Message, helmChartFailedPrefix) {
		status.Message = ""
	}
	apimeta.RemoveStatusCondition(&status.Conditions, appv1alpha1.RancherManagerConditionReady)
	apimeta.RemoveStatusCondition(&status.Conditions, appv1alpha1.RancherManagerConditionHostAddressChanged)
}

// runUninstallSteps runs each uninstall step in turn. It returns the first
// step that isn't done and the error that keeps it waiting, or "" and nil
// once every step is done. Each step checks what is left, so a pass may
// repeat steps that an earlier pass finished.
func (r *Reconciler) runUninstallSteps(ctx context.Context, status *appv1alpha1.RancherManagerStatus) (string, error) {
	steps := []struct {
		name string
		run  func(context.Context) error
	}{
		{appv1alpha1.RancherManagerStepDeleteClusters, r.deleteManagedClusters},
		{appv1alpha1.RancherManagerStepRemoveRancher, func(ctx context.Context) error {
			return r.deleteOurHelmChart(ctx, rancherChartName)
		}},
		{appv1alpha1.RancherManagerStepCleanUp, func(ctx context.Context) error {
			return cleanUpRancher(ctx, r.guest.Client(), r.guest.CRDs(), r.guest.Discovery())
		}},
		{appv1alpha1.RancherManagerStepRemoveCertManager, func(ctx context.Context) error {
			return r.removeCertManager(ctx, &status.CertManager)
		}},
	}
	if err := r.connectGuest(); err != nil {
		// While the guest cluster is unreachable, report the step that the
		// last pass reached, so that status.Step doesn't jump back to the
		// first step. On the uninstall's first pass, status.Step doesn't name
		// an uninstall step yet, so report the first one.
		for _, step := range steps {
			if step.name == status.Step {
				return step.name, err
			}
		}
		return appv1alpha1.RancherManagerStepDeleteClusters, err
	}
	for _, step := range steps {
		if err := step.run(ctx); err != nil {
			return step.name, err
		}
	}
	return "", nil
}

// deleteManagedClusters deletes the provisioning Clusters in
// managedClustersNamespace, so that Rancher deletes their machines. It
// returns errWaiting until the Clusters are gone and the capi controller
// has removed every node VM of the guest cluster.
func (r *Reconciler) deleteManagedClusters(ctx context.Context) error {
	guest := r.guest.Client()
	clusters, err := listObjects(ctx, guest, provisioningClusterGVK, client.InNamespace(managedClustersNamespace))
	if err != nil {
		return err
	}
	for i := range clusters {
		if err := deleteUnlessDeleting(ctx, guest, &clusters[i]); err != nil {
			return err
		}
	}
	if len(clusters) > 0 {
		return errWaiting
	}
	vms, err := r.listNodeVMs(ctx)
	if err != nil {
		return err
	}
	if len(vms) > 0 {
		return errWaiting
	}
	return nil
}

// listNodeVMs lists the LimaVMs in rdd's control plane that the capi
// controller created for the current guest cluster.
func (r *Reconciler) listNodeVMs(ctx context.Context) ([]limav1alpha1.LimaVM, error) {
	var kubeSystem corev1.Namespace
	if err := r.guest.Client().Get(ctx, client.ObjectKey{Name: metav1.NamespaceSystem}, &kubeSystem); err != nil {
		return nil, err
	}
	var vms limav1alpha1.LimaVMList
	if err := r.List(ctx, &vms, client.InNamespace(capiv1alpha1.NodeVMNamespace),
		client.MatchingLabels{capiv1alpha1.NodeVMGuestClusterUIDLabel: string(kubeSystem.UID)}); err != nil {
		return nil, fmt.Errorf("list node VMs: %w", err)
	}
	return vms.Items, nil
}

// deleteOurHelmChart deletes HelmChart kube-system/name when it has our
// label, and returns errWaiting until it is gone. helm-controller's finalizer
// uninstalls the chart's release before the HelmChart goes. A HelmChart that
// someone else created stays.
func (r *Reconciler) deleteOurHelmChart(ctx context.Context, name string) error {
	chart, err := r.getHelmChart(ctx, name)
	if err != nil {
		return err
	}
	if chart == nil || !managedByRDD(chart) {
		return nil
	}
	if err := deleteUnlessDeleting(ctx, r.guest.Client(), chart); err != nil {
		return err
	}
	return errWaiting
}

// removeCertManager uninstalls the cert-manager that rdd installed, unless
// a Certificate, Issuer or ClusterIssuer is left in the guest cluster. In
// that case it keeps cert-manager and lists those objects in
// certManager.KeptFor. A cert-manager that someone else installed stays.
// Once rdd's HelmChart is gone, it deletes cert-manager's CRDs, because the
// chart leaves them behind on uninstall. Then it deletes
// certManagerNamespace. The HelmChart created that namespace, and Helm
// doesn't delete it. It returns errWaiting until the HelmChart, the CRDs
// and the namespace are gone.
func (r *Reconciler) removeCertManager(ctx context.Context, certManager *appv1alpha1.CertManagerStatus) error {
	chart, err := r.getHelmChart(ctx, certManagerChartName)
	if err != nil {
		return err
	}
	switch {
	case chart != nil && !managedByRDD(chart):
		return nil
	case chart != nil:
		users, err := listCertManagerUsers(ctx, r.guest.Client())
		if err != nil {
			return err
		}
		certManager.KeptFor = certManagerKeptFor(users)
		if len(certManager.KeptFor) > 0 {
			return nil
		}
		return r.deleteOurHelmChart(ctx, certManagerChartName)
	case certManager.Source == appv1alpha1.CertManagerSourceRDD && len(certManager.KeptFor) == 0:
		// The HelmChart that rdd installed is gone, so its CRDs and its
		// namespace go too.
		if err := deleteCRDs(ctx, r.guest.CRDs(), r.guest.Client(), certManagerGroup); err != nil {
			return err
		}
		var namespace corev1.Namespace
		if err := r.guest.Client().Get(ctx, client.ObjectKey{Name: certManagerNamespace}, &namespace); err != nil {
			return client.IgnoreNotFound(err)
		}
		if err := deleteUnlessDeleting(ctx, r.guest.Client(), &namespace); err != nil {
			return err
		}
		return errWaiting
	default:
		return nil
	}
}

// listCertManagerUsers lists the Certificates, Issuers and ClusterIssuers in
// the guest cluster.
func listCertManagerUsers(ctx context.Context, c client.Client) ([]unstructured.Unstructured, error) {
	var users []unstructured.Unstructured
	for _, gvk := range certManagerUserGVKs {
		objects, err := listObjects(ctx, c, gvk)
		if err != nil {
			return nil, err
		}
		users = append(users, objects...)
	}
	return users, nil
}

// certManagerKeptFor returns users, the Certificates, Issuers and
// ClusterIssuers in the guest cluster, as sorted strings. A namespaced
// object becomes "<kind> <namespace>/<name>", and a cluster-scoped one
// "<kind> <name>". rdd keeps the cert-manager that it installed while this
// list isn't empty, and removes it when the list is nil.
func certManagerKeptFor(users []unstructured.Unstructured) []string {
	var keptFor []string
	for _, user := range users {
		name := user.GetName()
		if user.GetNamespace() != "" {
			name = user.GetNamespace() + "/" + name
		}
		keptFor = append(keptFor, user.GetKind()+" "+name)
	}
	slices.Sort(keptFor)
	return keptFor
}

// refreshManagedClusters writes the clusters that Rancher Manager
// provisioned, and their node VMs, into status. When the guest cluster can't
// be read, status keeps the last list.
func (r *Reconciler) refreshManagedClusters(ctx context.Context, status *appv1alpha1.RancherManagerStatus) {
	clusters, err := r.listManagedClusters(ctx)
	if err != nil {
		logf.FromContext(ctx).V(1).Info("Cannot list the clusters that Rancher Manager provisioned", "err", err)
		return
	}
	status.ManagedClusters = clusters
}

// listManagedClusters reads the provisioning Clusters and LimaMachines in
// managedClustersNamespace, and the node VMs of the guest cluster, and
// returns the clusters with their node VMs.
func (r *Reconciler) listManagedClusters(ctx context.Context) ([]appv1alpha1.ManagedCluster, error) {
	if err := r.connectGuest(); err != nil {
		return nil, err
	}
	guest := r.guest.Client()
	clusters, err := listObjects(ctx, guest, provisioningClusterGVK, client.InNamespace(managedClustersNamespace))
	if err != nil {
		return nil, err
	}
	machines, err := listObjects(ctx, guest, limaMachineGVK, client.InNamespace(managedClustersNamespace))
	if err != nil {
		return nil, err
	}
	vms, err := r.listNodeVMs(ctx)
	if err != nil {
		return nil, err
	}
	return managedClusters(clusters, machines, vms), nil
}

// managedClusters returns the names of clusters, each with the names of its
// node VMs among vms, sorted by name. The capi controller names a node VM
// after its LimaMachine and labels it with the LimaMachine's namespace and
// name; the LimaMachine's clusterNameLabel names its cluster.
func managedClusters(clusters, machines []unstructured.Unstructured, vms []limav1alpha1.LimaVM) []appv1alpha1.ManagedCluster {
	clusterOfMachine := map[types.NamespacedName]string{}
	for _, machine := range machines {
		key := types.NamespacedName{Namespace: machine.GetNamespace(), Name: machine.GetName()}
		clusterOfMachine[key] = machine.GetLabels()[clusterNameLabel]
	}
	nodeVMs := map[string][]string{}
	for _, vm := range vms {
		key := types.NamespacedName{Namespace: vm.Labels[capiv1alpha1.NodeVMMachineNamespaceLabel], Name: vm.Labels[capiv1alpha1.NodeVMMachineNameLabel]}
		if cluster, ok := clusterOfMachine[key]; ok {
			nodeVMs[cluster] = append(nodeVMs[cluster], vm.Name)
		}
	}
	var result []appv1alpha1.ManagedCluster
	for _, cluster := range clusters {
		names := nodeVMs[cluster.GetName()]
		slices.Sort(names)
		result = append(result, appv1alpha1.ManagedCluster{Name: cluster.GetName(), NodeVMs: names})
	}
	slices.SortFunc(result, func(a, b appv1alpha1.ManagedCluster) int { return strings.Compare(a.Name, b.Name) })
	return result
}

// listObjects lists the objects of gvk. It returns nil when the guest
// cluster doesn't serve gvk.
func listObjects(ctx context.Context, c client.Client, gvk schema.GroupVersionKind, opts ...client.ListOption) ([]unstructured.Unstructured, error) {
	list := &unstructured.UnstructuredList{}
	list.SetGroupVersionKind(gvk.GroupVersion().WithKind(gvk.Kind + "List"))
	err := c.List(ctx, list, opts...)
	if apimeta.IsNoMatchError(err) || apierrors.IsNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", gvk.Kind, err)
	}
	return list.Items, nil
}

// deleteUnlessDeleting deletes obj unless its deletion already started.
func deleteUnlessDeleting(ctx context.Context, c client.Client, obj client.Object) error {
	if obj.GetDeletionTimestamp() != nil {
		return nil
	}
	return client.IgnoreNotFound(c.Delete(ctx, obj))
}
