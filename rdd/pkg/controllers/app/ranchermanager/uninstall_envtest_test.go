// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gotest.tools/v3/assert"

	admissionregistrationv1 "k8s.io/api/admissionregistration/v1"
	corev1 "k8s.io/api/core/v1"
	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/utils/ptr"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	capiv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/capi/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/crds"
)

var (
	certificateGVK = schema.GroupVersionKind{Group: "cert-manager.io", Version: "v1", Kind: "Certificate"}
	configMapGVK   = schema.GroupVersionKind{Version: "v1", Kind: "ConfigMap"}
	leaseGVK       = schema.GroupVersionKind{Group: "coordination.k8s.io", Version: "v1", Kind: "Lease"}
	roleGVK        = schema.GroupVersionKind{Group: "rbac.authorization.k8s.io", Version: "v1", Kind: "Role"}
	roleBindingGVK = schema.GroupVersionKind{Group: "rbac.authorization.k8s.io", Version: "v1", Kind: "RoleBinding"}
	clusterRoleGVK = schema.GroupVersionKind{Group: "rbac.authorization.k8s.io", Version: "v1", Kind: "ClusterRole"}

	clusterRoleBindingGVK = schema.GroupVersionKind{Group: "rbac.authorization.k8s.io", Version: "v1", Kind: "ClusterRoleBinding"}

	// certManagerCRDs stand in for cert-manager's CRDs, acme.cert-manager.io's
	// Order among them.
	certManagerCRDs = []string{
		standInCRD("cert-manager.io", "v1", "Certificate", "certificates", "Namespaced"),
		standInCRD("cert-manager.io", "v1", "Issuer", "issuers", "Namespaced"),
		standInCRD("cert-manager.io", "v1", "ClusterIssuer", "clusterissuers", "Cluster"),
		standInCRD("acme.cert-manager.io", "v1", "Order", "orders", "Namespaced"),
	}
)

// create creates obj of gvk named namespace/name with fields, and returns it.
func (it *installTest) create(gvk schema.GroupVersionKind, namespace, name string, fields map[string]any) *unstructured.Unstructured {
	it.t.Helper()
	obj := &unstructured.Unstructured{Object: fields}
	if obj.Object == nil {
		obj.Object = map[string]any{}
	}
	obj.SetGroupVersionKind(gvk)
	obj.SetNamespace(namespace)
	obj.SetName(name)
	assert.NilError(it.t, it.c.Create(it.ctx, obj))
	return obj
}

// createNamespace creates namespace name unless it exists.
func (it *installTest) createNamespace(name string) {
	it.t.Helper()
	err := it.c.Create(it.ctx, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: name}})
	assert.Assert(it.t, err == nil || apierrors.IsAlreadyExists(err), err)
}

// crdExists reports whether CRD name exists, deleting or not.
func (it *installTest) crdExists(name string) bool {
	it.t.Helper()
	_, err := it.crds.Get(it.ctx, name, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		return false
	}
	assert.NilError(it.t, err)
	return true
}

// waitGone waits until obj is gone.
func (it *installTest) waitGone(obj client.Object) {
	it.t.Helper()
	assert.NilError(it.t, wait.PollUntilContextTimeout(it.ctx, 100*time.Millisecond, time.Minute, true, func(ctx context.Context) (bool, error) {
		err := it.c.Get(ctx, client.ObjectKeyFromObject(obj), obj)
		return apierrors.IsNotFound(err), client.IgnoreNotFound(err)
	}), "%s", obj.GetName())
}

// namespaceDeleting reports whether namespace name exists and its deletion
// has started.
func (it *installTest) namespaceDeleting(name string) bool {
	it.t.Helper()
	var namespace corev1.Namespace
	assert.NilError(it.t, it.c.Get(it.ctx, client.ObjectKey{Name: name}, &namespace))
	return namespace.DeletionTimestamp != nil
}

// finishNamespaceDeletion finishes deleting namespace name, and waits until
// it is gone. The namespace controller would do this, but envtest doesn't
// run it.
func (it *installTest) finishNamespaceDeletion(name string) {
	it.t.Helper()
	var namespace corev1.Namespace
	assert.NilError(it.t, it.c.Get(it.ctx, client.ObjectKey{Name: name}, &namespace))
	namespace.Spec.Finalizers = nil
	assert.NilError(it.t, it.c.SubResource("finalize").Update(it.ctx, &namespace))
	it.waitGone(&namespace)
}

// startUninstall writes the status of an installed Rancher Manager whose
// cert-manager came from source, and sets spec.installed to false.
func (it *installTest) startUninstall(source appv1alpha1.CertManagerSource) {
	it.t.Helper()
	var manager appv1alpha1.RancherManager
	assert.NilError(it.t, it.c.Get(it.ctx, client.ObjectKey{Name: appv1alpha1.RancherManagerName}, &manager))
	manager.Status.Phase = appv1alpha1.RancherManagerPhaseInstalled
	manager.Status.URL = "https://rancher.192.0.2.5.sslip.io"
	manager.Status.HostAddress = "192.0.2.5"
	manager.Status.CurrentHostAddress = "192.0.2.5"
	manager.Status.BootstrapPassword = "s3cret"
	manager.Status.CertManager = appv1alpha1.CertManagerStatus{Source: source}
	apimeta.SetStatusCondition(&manager.Status.Conditions, metav1.Condition{
		Type: appv1alpha1.RancherManagerConditionReady, Status: metav1.ConditionTrue, Reason: "Available",
	})
	apimeta.SetStatusCondition(&manager.Status.Conditions, metav1.Condition{
		Type: appv1alpha1.RancherManagerConditionHostAddressChanged, Status: metav1.ConditionFalse, Reason: "AddressUnchanged",
	})
	assert.NilError(it.t, it.c.Status().Update(it.ctx, &manager))
	it.setInstalled(false)
}

// setInstalled sets spec.installed.
func (it *installTest) setInstalled(installed bool) {
	it.t.Helper()
	manager := &appv1alpha1.RancherManager{ObjectMeta: metav1.ObjectMeta{Name: appv1alpha1.RancherManagerName}}
	patch := client.RawPatch(client.Merge.Type(), fmt.Appendf(nil, `{"spec":{"installed":%t}}`, installed))
	assert.NilError(it.t, it.c.Patch(it.ctx, manager, patch))
}

// reconcileUntilNotInstalled runs passes until the phase is NotInstalled,
// and returns the singleton and the last pass's requeue.
func (it *installTest) reconcileUntilNotInstalled() (*appv1alpha1.RancherManager, time.Duration) {
	it.t.Helper()
	var manager appv1alpha1.RancherManager
	for range 50 {
		result, err := it.r.Reconcile(it.ctx, ctrl.Request{})
		assert.NilError(it.t, err)
		assert.NilError(it.t, it.c.Get(it.ctx, client.ObjectKey{Name: appv1alpha1.RancherManagerName}, &manager))
		if manager.Status.Phase == appv1alpha1.RancherManagerPhaseNotInstalled {
			return &manager, result.RequeueAfter
		}
		time.Sleep(100 * time.Millisecond)
	}
	assert.Assert(it.t, false, "still %s at step %s", manager.Status.Phase, manager.Status.Step)
	return nil, 0
}

// assertUninstalled checks that the status of manager no longer describes
// an installed Rancher Manager.
func assertUninstalled(t *testing.T, manager *appv1alpha1.RancherManager) {
	t.Helper()
	status := manager.Status
	assert.Equal(t, status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	assert.Equal(t, status.Step, "")
	assert.Equal(t, status.URL, "")
	assert.Equal(t, status.HostAddress, "")
	assert.Equal(t, status.CurrentHostAddress, "")
	assert.Equal(t, status.BootstrapPassword, "")
	assert.Assert(t, status.ManagedClusters == nil, "%v", status.ManagedClusters)
	assert.Assert(t, apimeta.FindStatusCondition(status.Conditions, appv1alpha1.RancherManagerConditionReady) == nil)
	assert.Assert(t, apimeta.FindStatusCondition(status.Conditions, appv1alpha1.RancherManagerConditionHostAddressChanged) == nil)
}

func TestReconcileUninstall(t *testing.T) {
	limaVMCRD, err := os.ReadFile(filepath.Join("..", "..", "lima", "limavm", "crd.yaml"))
	assert.NilError(t, err)
	extraCRDs := append([]string{
		string(limaVMCRD),
		standInCRD("provisioning.cattle.io", "v1", "Cluster", "clusters", "Namespaced"),
		standInCRD("infrastructure.cluster.x-k8s.io", "v1alpha1", "LimaMachine", "limamachines", "Namespaced"),
		standInCRD("cluster.x-k8s.io", "v1beta2", "Machine", "machines", "Namespaced"),
		standInCRD("example.com", "v1", "Widget", "widgets", "Namespaced"),
	}, certManagerCRDs...)
	it, app := newInstallTest(t, extraCRDs...)
	ctx, c := it.ctx, it.c
	it.setAppReady(app)
	it.reconcile(requeueIdle)

	// The guest cluster of an installed Rancher Manager, with one managed
	// cluster that has one node VM.
	certManager, err := certManagerChart()
	assert.NilError(t, err)
	assert.NilError(t, c.Create(ctx, certManager))
	rancher, err := rancherChart("community", "2.15.3", "rancher.192.0.2.5.sslip.io")
	assert.NilError(t, err)
	assert.NilError(t, c.Create(ctx, rancher))
	certManagerKey := client.ObjectKey{Namespace: "kube-system", Name: "cert-manager"}
	rancherKey := client.ObjectKey{Namespace: "kube-system", Name: "rancher"}
	for _, namespace := range []string{"fleet-default", "cattle-system", "web", capiv1alpha1.NodeVMNamespace} {
		it.createNamespace(namespace)
	}
	cluster := it.create(provisioningClusterGVK, "fleet-default", "lima-demo", nil)
	cluster.SetFinalizers([]string{"test.example.com/hold"})
	assert.NilError(t, c.Update(ctx, cluster))
	it.create(limaMachineGVK, "fleet-default", "lima-demo-pool-1", map[string]any{
		"metadata": map[string]any{"labels": map[string]any{clusterNameLabel: "lima-demo"}},
	})
	var kubeSystem corev1.Namespace
	assert.NilError(t, c.Get(ctx, client.ObjectKey{Name: "kube-system"}, &kubeSystem))
	nodeVM := &limav1alpha1.LimaVM{
		ObjectMeta: metav1.ObjectMeta{Namespace: capiv1alpha1.NodeVMNamespace, Name: "lima-demo-pool-1", Labels: map[string]string{
			capiv1alpha1.NodeVMGuestClusterUIDLabel:  string(kubeSystem.UID),
			capiv1alpha1.NodeVMMachineNamespaceLabel: "fleet-default",
			capiv1alpha1.NodeVMMachineNameLabel:      "lima-demo-pool-1",
		}},
		Spec: limav1alpha1.LimaVMSpec{TemplateRef: limav1alpha1.TemplateReference{Name: "unused"}},
	}
	assert.NilError(t, c.Create(ctx, nodeVM))
	setting := it.create(settingGVK, "", "server-url", map[string]any{"value": "https://rancher.192.0.2.5.sslip.io"})
	setting.SetFinalizers([]string{"controller.cattle.io/hold"})
	assert.NilError(t, c.Update(ctx, setting))
	webhook := &admissionregistrationv1.ValidatingWebhookConfiguration{ObjectMeta: metav1.ObjectMeta{Name: "rancher.cattle.io"}}
	assert.NilError(t, c.Create(ctx, webhook))
	apiService := it.create(apiServiceGVK, "", "v1.ext.cattle.io", map[string]any{"spec": map[string]any{
		"group": "ext.cattle.io", "version": "v1", "groupPriorityMinimum": int64(100), "versionPriority": int64(100),
		"service": map[string]any{"namespace": "cattle-system", "name": "imperative-api-extension"},
	}})
	lease := it.create(leaseGVK, "kube-system", "cattle-controllers", nil)
	// k3s's helm-controller binds cluster-admin to the ServiceAccount of each
	// HelmChart's install Job.
	helmBinding := func(namespace, chart string) *unstructured.Unstructured {
		return it.create(clusterRoleBindingGVK, "", "helm-"+namespace+"-"+chart, map[string]any{
			"roleRef":  map[string]any{"apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "cluster-admin"},
			"subjects": []any{map[string]any{"kind": "ServiceAccount", "namespace": namespace, "name": "helm-" + chart}},
		})
	}
	uiPluginBinding := helmBinding("cattle-ui-plugin-system", "rancher-desktop")
	traefikBinding := helmBinding("kube-system", "traefik")
	it.create(certificateGVK, "web", "site", nil)
	it.createNamespace(certManagerNamespace)

	// These objects have finalizers that stay until someone clears them, as
	// Rancher's do once Rancher's controllers are gone. CleanUp clears the
	// finalizers of the objects in Rancher's namespaces and of the
	// cluster-scoped objects that a Rancher object owns. It leaves the other
	// objects' finalizers alone.
	hold := map[string]any{"metadata": map[string]any{"finalizers": []any{"test.example.com/hold"}}}
	ownedBy := func(apiVersion, kind string) map[string]any {
		return map[string]any{"metadata": map[string]any{
			"finalizers": []any{"test.example.com/hold"},
			"ownerReferences": []any{map[string]any{
				"apiVersion": apiVersion, "kind": kind, "name": "local", "uid": "0b4c6f6e-0000-4000-8000-000000000001",
			}},
		}}
	}
	cleared := []struct {
		gvk schema.GroupVersionKind
		key client.ObjectKey
	}{
		{roleGVK, client.ObjectKey{Namespace: "cattle-system", Name: "auth-prov"}},
		{roleBindingGVK, client.ObjectKey{Namespace: "cattle-system", Name: "auth-prov"}},
		{clusterRoleGVK, client.ObjectKey{Name: "local-clusterowner"}},
	}
	kept := []struct {
		gvk schema.GroupVersionKind
		key client.ObjectKey
	}{
		{configMapGVK, client.ObjectKey{Namespace: "web", Name: "held"}},
		{clusterRoleGVK, client.ObjectKey{Name: "unowned"}},
		{clusterRoleGVK, client.ObjectKey{Name: "helm-owned"}},
	}
	it.create(roleGVK, "cattle-system", "auth-prov", hold)
	it.create(roleBindingGVK, "cattle-system", "auth-prov", map[string]any{
		"metadata": hold["metadata"],
		"roleRef":  map[string]any{"apiGroup": "rbac.authorization.k8s.io", "kind": "Role", "name": "auth-prov"},
	})
	it.create(clusterRoleGVK, "", "local-clusterowner", ownedBy("management.cattle.io/v3", "Cluster"))
	it.create(configMapGVK, "web", "held", hold)
	it.create(clusterRoleGVK, "", "unowned", hold)
	it.create(clusterRoleGVK, "", "helm-owned", ownedBy("helm.cattle.io/v1", "HelmChart"))

	// Widgets can't be listed, because their conversion webhook is down;
	// CleanUp must finish anyway.
	it.create(schema.GroupVersionKind{Group: "example.com", Version: "v1", Kind: "Widget"}, "web", "broken", nil)
	widgetCRD, err := it.crds.Get(ctx, "widgets.example.com", metav1.GetOptions{})
	assert.NilError(t, err)
	widgetCRD.Spec.Versions[0].Storage = false
	v2 := widgetCRD.Spec.Versions[0]
	v2.Name, v2.Storage = "v2", true
	widgetCRD.Spec.Versions = append(widgetCRD.Spec.Versions, v2)
	widgetCRD.Spec.Conversion = &apiextensionsv1.CustomResourceConversion{
		Strategy: apiextensionsv1.WebhookConverter,
		Webhook: &apiextensionsv1.WebhookConversion{
			ClientConfig:             &apiextensionsv1.WebhookClientConfig{URL: ptr.To("https://127.0.0.1:1/convert")},
			ConversionReviewVersions: []string{"v1"},
		},
	}
	_, err = it.crds.Update(ctx, widgetCRD, metav1.UpdateOptions{})
	assert.NilError(t, err)
	assert.NilError(t, crds.WaitEstablished(ctx, it.crds, widgetCRD.Name, time.Minute))

	// Turning spec.installed off starts the uninstall, which deletes the
	// managed cluster and waits for it to go.
	it.startUninstall(appv1alpha1.CertManagerSourceRDD)
	manager := it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseUninstalling)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepDeleteClusters)
	assert.DeepEqual(t, manager.Status.ManagedClusters, []appv1alpha1.ManagedCluster{
		{Name: "lima-demo", NodeVMs: []string{"lima-demo-pool-1"}},
	})
	cluster = it.get(provisioningClusterGVK, client.ObjectKeyFromObject(cluster))
	assert.Assert(t, cluster.GetDeletionTimestamp() != nil)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) != nil)

	// Turning spec.installed on again doesn't stop the uninstall.
	it.setInstalled(true)

	// With the cluster gone, the uninstall waits for its node VM.
	cluster.SetFinalizers(nil)
	assert.NilError(t, c.Update(ctx, cluster))
	it.waitGone(cluster)
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseUninstalling)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepDeleteClusters)
	assert.Assert(t, manager.Status.ManagedClusters == nil, "%v", manager.Status.ManagedClusters)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) != nil)

	// With the node VM gone, the rancher HelmChart goes.
	assert.NilError(t, c.Delete(ctx, nodeVM))
	it.waitGone(nodeVM)
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepRemoveRancher)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) == nil)

	// The cleanup deletes Rancher's and Cluster API's CRDs, webhooks, API
	// services and namespaces, and keeps k3s's HelmChart CRD. The Setting's
	// finalizer, which no controller removes any more, doesn't keep its CRD.
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepCleanUp)
	for _, obj := range []client.Object{webhook, apiService, lease, uiPluginBinding} {
		err := c.Get(ctx, client.ObjectKeyFromObject(obj), obj)
		assert.Assert(t, apierrors.IsNotFound(err), "%s: %v", obj.GetName(), err)
	}
	assert.Assert(t, it.get(clusterRoleBindingGVK, client.ObjectKeyFromObject(traefikBinding)) != nil)
	for _, name := range []string{"settings.management.cattle.io", "clusters.provisioning.cattle.io", "machines.cluster.x-k8s.io", "limamachines.infrastructure.cluster.x-k8s.io"} {
		assert.NilError(t, wait.PollUntilContextTimeout(ctx, 100*time.Millisecond, time.Minute, true, func(context.Context) (bool, error) {
			return !it.crdExists(name), nil
		}), name)
	}
	assert.Assert(t, it.crdExists("helmcharts.helm.cattle.io"))
	assert.Assert(t, it.crdExists("certificates.cert-manager.io"))
	var cattleSystem, web corev1.Namespace
	assert.NilError(t, c.Get(ctx, client.ObjectKey{Name: "cattle-system"}, &cattleSystem))
	assert.Assert(t, cattleSystem.DeletionTimestamp != nil)
	assert.NilError(t, c.Get(ctx, client.ObjectKey{Name: "web"}, &web))
	assert.Assert(t, web.DeletionTimestamp == nil)
	for _, obj := range cleared {
		assert.Check(t, it.get(obj.gvk, obj.key).GetFinalizers() == nil, "%s %s", obj.gvk.Kind, obj.key)
	}
	for _, obj := range kept {
		assert.Check(t, it.get(obj.gvk, obj.key).GetFinalizers() != nil, "%s %s", obj.gvk.Kind, obj.key)
	}

	// envtest doesn't run the namespace controller, so the test finishes the
	// deletion of Rancher's namespaces. Then cert-manager stays, because a
	// Certificate uses it.
	it.finishNamespaceDeletion("cattle-system")
	it.finishNamespaceDeletion("fleet-default")
	manager, requeue := it.reconcileUntilNotInstalled()
	assertUninstalled(t, manager)
	assert.Equal(t, requeue, requeueBusy, "spec.installed is true, so the install comes next")
	assert.Equal(t, manager.Status.CertManager.Source, appv1alpha1.CertManagerSourceRDD)
	assert.DeepEqual(t, manager.Status.CertManager.KeptFor, []string{"Certificate web/site"})
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) != nil)
	assert.Assert(t, it.crdExists("certificates.cert-manager.io"))
	assert.Assert(t, !it.namespaceDeleting(certManagerNamespace))

	// CleanUp finished despite the Widgets, so repair their CRD. While it is
	// broken, the API server answers each list of Widgets with 429 Too Many
	// Requests, and client-go retries those. The later uninstall steps run
	// CleanUp again on every pass, and each pass would wait for the retries.
	widgetCRD, err = it.crds.Get(ctx, widgetCRD.Name, metav1.GetOptions{})
	assert.NilError(t, err)
	widgetCRD.Spec.Conversion = &apiextensionsv1.CustomResourceConversion{Strategy: apiextensionsv1.NoneConverter}
	_, err = it.crds.Update(ctx, widgetCRD, metav1.UpdateOptions{})
	assert.NilError(t, err)

	// Starting the next install clears the list of objects that kept
	// cert-manager.
	manager.Spec.Edition, manager.Spec.Version = "community", "2.15.3"
	assert.NilError(t, c.Update(ctx, manager))
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseInstalling)
	assert.Assert(t, manager.Status.CertManager.KeptFor == nil, "%v", manager.Status.CertManager.KeptFor)

	// A cert-manager and a rancher HelmChart that someone else installed
	// stay. The Certificate isn't listed in KeptFor, because rdd didn't
	// install this cert-manager.
	certManager = it.get(helmChartGVK, certManagerKey)
	certManager.SetLabels(nil)
	assert.NilError(t, c.Update(ctx, certManager))
	rancher.SetResourceVersion("")
	rancher.SetLabels(nil)
	assert.NilError(t, c.Create(ctx, rancher))
	it.startUninstall(appv1alpha1.CertManagerSourcePreexisting)
	manager, _ = it.reconcileUntilNotInstalled()
	assertUninstalled(t, manager)
	assert.Equal(t, manager.Status.CertManager.Source, appv1alpha1.CertManagerSource(""))
	assert.Assert(t, manager.Status.CertManager.KeptFor == nil)
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) != nil)
	for _, name := range []string{"certificates.cert-manager.io", "orders.acme.cert-manager.io"} {
		assert.Assert(t, it.crdExists(name), name)
	}
	assert.Assert(t, !it.namespaceDeleting(certManagerNamespace))

	assert.Assert(t, it.get(helmChartGVK, rancherKey) != nil)
	assert.NilError(t, c.Delete(ctx, it.get(helmChartGVK, rancherKey)))

	// Without Certificates, Issuers and ClusterIssuers, the cert-manager
	// that rdd installed goes, with its CRDs and the namespace that its
	// HelmChart created.
	assert.NilError(t, c.Delete(ctx, it.get(certificateGVK, client.ObjectKey{Namespace: "web", Name: "site"})))
	certManager.SetLabels(map[string]string{managedByLabel: managedByValue})
	assert.NilError(t, c.Update(ctx, certManager))
	it.startUninstall(appv1alpha1.CertManagerSourceRDD)
	for range 50 {
		if it.namespaceDeleting(certManagerNamespace) {
			break
		}
		_, err := it.r.Reconcile(ctx, ctrl.Request{})
		assert.NilError(t, err)
		time.Sleep(100 * time.Millisecond)
	}
	assert.Assert(t, it.namespaceDeleting(certManagerNamespace))
	it.finishNamespaceDeletion(certManagerNamespace)
	manager, requeue = it.reconcileUntilNotInstalled()
	assertUninstalled(t, manager)
	assert.Equal(t, requeue, requeueIdle)
	assert.Equal(t, manager.Status.CertManager.Source, appv1alpha1.CertManagerSource(""))
	assert.Assert(t, manager.Status.CertManager.KeptFor == nil)
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) == nil)
	for _, name := range []string{"certificates.cert-manager.io", "issuers.cert-manager.io", "clusterissuers.cert-manager.io", "orders.acme.cert-manager.io"} {
		assert.Assert(t, !it.crdExists(name), name)
	}
	assert.Assert(t, it.crdExists("helmcharts.helm.cattle.io"))
}
