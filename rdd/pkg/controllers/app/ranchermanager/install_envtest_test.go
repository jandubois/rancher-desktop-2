// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gotest.tools/v3/assert"

	admissionregistrationv1 "k8s.io/api/admissionregistration/v1"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apiextensionsclientset "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset"
	apiextensionsv1client "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset/typed/apiextensions/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/envtest"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/crds"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/testapiserver"
)

// helmChartCRD and settingCRD stand in for k3s's HelmChart and Rancher's
// Setting CRDs, and accept any fields.
const (
	helmChartCRD = `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: helmcharts.helm.cattle.io
spec:
  group: helm.cattle.io
  names: {kind: HelmChart, listKind: HelmChartList, plural: helmcharts, singular: helmchart}
  scope: Namespaced
  versions:
  - name: v1
    served: true
    storage: true
    subresources: {status: {}}
    schema:
      openAPIV3Schema: {type: object, x-kubernetes-preserve-unknown-fields: true}
`
	settingCRD = `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: settings.management.cattle.io
spec:
  group: management.cattle.io
  names: {kind: Setting, listKind: SettingList, plural: settings, singular: setting}
  scope: Cluster
  versions:
  - name: v3
    served: true
    storage: true
    schema:
      openAPIV3Schema: {type: object, x-kubernetes-preserve-unknown-fields: true}
`
)

// standInCRD returns a CRD for kind in group and version, with scope
// Namespaced or Cluster, that accepts any fields.
func standInCRD(group, version, kind, plural, scope string) string {
	return fmt.Sprintf(`apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: %[4]s.%[1]s
spec:
  group: %[1]s
  names: {kind: %[3]s, listKind: %[3]sList, plural: %[4]s}
  scope: %[5]s
  versions:
  - name: %[2]s
    served: true
    storage: true
    schema:
      openAPIV3Schema: {type: object, x-kubernetes-preserve-unknown-fields: true}
`, group, version, kind, plural, scope)
}

// installTest holds a test's reconciler and a client of its envtest server.
// That one server is both rdd's control plane and the guest cluster.
type installTest struct {
	t    *testing.T
	ctx  context.Context
	c    client.Client
	r    *Reconciler
	crds apiextensionsv1client.CustomResourceDefinitionInterface
}

// reconcile runs a pass and returns the singleton afterwards.
func (it *installTest) reconcile(wantRequeue time.Duration) *appv1alpha1.RancherManager {
	it.t.Helper()
	result, err := it.r.Reconcile(it.ctx, ctrl.Request{})
	assert.NilError(it.t, err)
	assert.Equal(it.t, result.RequeueAfter, wantRequeue)
	var manager appv1alpha1.RancherManager
	assert.NilError(it.t, it.c.Get(it.ctx, client.ObjectKey{Name: appv1alpha1.RancherManagerName}, &manager))
	return &manager
}

// get reads the object of gvk at key as unstructured; it returns nil when
// the object is missing.
func (it *installTest) get(gvk schema.GroupVersionKind, key client.ObjectKey) *unstructured.Unstructured {
	it.t.Helper()
	obj := &unstructured.Unstructured{}
	obj.SetGroupVersionKind(gvk)
	err := it.c.Get(it.ctx, key, obj)
	if apierrors.IsNotFound(err) {
		return nil
	}
	assert.NilError(it.t, err)
	return obj
}

// createDeployment creates Deployment namespace/name, and its namespace.
func (it *installTest) createDeployment(namespace, name string) *appsv1.Deployment {
	it.t.Helper()
	err := it.c.Create(it.ctx, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: namespace}})
	assert.Assert(it.t, err == nil || apierrors.IsAlreadyExists(err), err)
	labels := map[string]string{"app": name}
	deployment := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Namespace: namespace, Name: name},
		Spec: appsv1.DeploymentSpec{
			Selector: &metav1.LabelSelector{MatchLabels: labels},
			Template: corev1.PodTemplateSpec{
				ObjectMeta: metav1.ObjectMeta{Labels: labels},
				Spec:       corev1.PodSpec{Containers: []corev1.Container{{Name: name, Image: name}}},
			},
		},
	}
	assert.NilError(it.t, it.c.Create(it.ctx, deployment))
	return deployment
}

// setAvailable sets deployment's Available condition to status.
func (it *installTest) setAvailable(deployment *appsv1.Deployment, status corev1.ConditionStatus) {
	it.t.Helper()
	deployment.Status.Conditions = []appsv1.DeploymentCondition{{Type: appsv1.DeploymentAvailable, Status: status}}
	assert.NilError(it.t, it.c.Status().Update(it.ctx, deployment))
}

// createSetting creates Rancher's Setting name with value.
func (it *installTest) createSetting(name, value string) {
	it.t.Helper()
	setting := &unstructured.Unstructured{Object: map[string]any{"value": value}}
	setting.SetGroupVersionKind(settingGVK)
	setting.SetName(name)
	assert.NilError(it.t, it.c.Create(it.ctx, setting))
}

// newInstallTest starts an envtest server with the App, RancherManager,
// HelmChart and Setting CRDs and with extraCRDs, creates an App whose
// Kubernetes isn't ready yet, and returns the test with that App. The
// reconciler's ping of Rancher always fails.
func newInstallTest(t *testing.T, extraCRDs ...string) (*installTest, *appv1alpha1.App) {
	t.Helper()
	env := testapiserver.Start(t)
	ctx := t.Context()
	clientset, err := apiextensionsclientset.NewForConfig(env.Config)
	assert.NilError(t, err)
	crdClient := clientset.ApiextensionsV1().CustomResourceDefinitions()
	appCRD, err := os.ReadFile(filepath.Join("..", "app", "crd.yaml"))
	assert.NilError(t, err)
	for _, data := range append([]string{string(appCRD), rancherManagerCRD, helmChartCRD, settingCRD}, extraCRDs...) {
		decoded, err := crds.Decode(data)
		assert.NilError(t, err)
		for _, crd := range decoded {
			_, err := crds.Apply(ctx, crdClient, &crd)
			assert.NilError(t, err)
			assert.NilError(t, crds.WaitEstablished(ctx, crdClient, crd.Name, time.Minute))
		}
	}

	user, err := env.AddUser(envtest.User{Name: "ranchermanager-test", Groups: []string{"system:masters"}}, nil)
	assert.NilError(t, err)
	kubeConfig, err := user.KubeConfig()
	assert.NilError(t, err)
	k3sConfigPath := filepath.Join(t.TempDir(), "k3s.yaml")
	assert.NilError(t, os.WriteFile(k3sConfigPath, kubeConfig, 0o600))

	scheme := k8sruntime.NewScheme()
	assert.NilError(t, appv1alpha1.AddToScheme(scheme))
	assert.NilError(t, limav1alpha1.AddToScheme(scheme))
	assert.NilError(t, corev1.AddToScheme(scheme))
	assert.NilError(t, appsv1.AddToScheme(scheme))
	assert.NilError(t, admissionregistrationv1.AddToScheme(scheme))
	c, err := client.New(env.Config, client.Options{Scheme: scheme})
	assert.NilError(t, err)
	app := &appv1alpha1.App{
		ObjectMeta: metav1.ObjectMeta{Name: appName},
		Spec: appv1alpha1.AppSpec{
			ContainerEngine: appv1alpha1.ContainerEngineSpec{Name: "moby"},
			Kubernetes:      appv1alpha1.KubernetesSpec{Enabled: true, Version: "v1.36.6"},
		},
	}
	assert.NilError(t, c.Create(ctx, app))

	r := &Reconciler{
		Client:            c,
		fetchIndex:        func(context.Context, string) ([]byte, error) { return []byte(testIndex), nil },
		createSingleton:   true,
		K3sConfigPath:     k3sConfigPath,
		lookupHostAddress: func(context.Context) (string, error) { return "192.0.2.5", nil },
		pingRancher:       func(context.Context, string) error { return errors.New("connection refused") },
	}
	return &installTest{t: t, ctx: ctx, c: c, r: r, crds: crdClient}, app
}

// setAppReady sets the App's Running and KubernetesReady conditions.
func (it *installTest) setAppReady(app *appv1alpha1.App) {
	it.t.Helper()
	app.Status.Conditions = []metav1.Condition{
		{Type: appv1alpha1.AppConditionRunning, Status: metav1.ConditionTrue, Reason: "Test", LastTransitionTime: metav1.Now()},
		{Type: appv1alpha1.AppConditionKubernetesReady, Status: metav1.ConditionTrue, Reason: "Test", LastTransitionTime: metav1.Now()},
	}
	assert.NilError(it.t, it.c.Status().Update(it.ctx, app))
}

func TestReconcileInstall(t *testing.T) {
	// The install waits until cert-manager's webhook admits an Issuer.
	// envtest doesn't run cert-manager's webhook, so a dry-run Issuer passes
	// once its CRD exists. The test leaves out the Certificate CRD, because
	// rdd takes that CRD to mean that someone else installed cert-manager.
	it, app := newInstallTest(t, standInCRD("cert-manager.io", "v1", "Issuer", "issuers", "Namespaced"))
	ctx, c, r := it.ctx, it.c, it.r
	k3sConfigPath := r.K3sConfigPath
	pingErr := errors.New("connection refused")
	r.pingRancher = func(context.Context, string) error { return pingErr }
	certManagerKey := client.ObjectKey{Namespace: "kube-system", Name: "cert-manager"}
	rancherKey := client.ObjectKey{Namespace: "kube-system", Name: "rancher"}
	setSpec := func(spec appv1alpha1.RancherManagerSpec) {
		t.Helper()
		manager := &appv1alpha1.RancherManager{ObjectMeta: metav1.ObjectMeta{Name: appv1alpha1.RancherManagerName}}
		patch := client.MergeFrom(manager.DeepCopy())
		manager.Spec = spec
		assert.NilError(t, c.Patch(ctx, manager, patch))
	}

	// While the App isn't ready, spec.installed doesn't start the install.
	it.reconcile(requeueIdle)
	setSpec(appv1alpha1.RancherManagerSpec{Installed: true, Edition: "community", Version: "2.15.3"})
	manager := it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) == nil)

	// An incompatible version is refused.
	it.setAppReady(app)
	setSpec(appv1alpha1.RancherManagerSpec{Installed: true, Edition: "community", Version: "2.14.1"})
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	assert.Equal(t, manager.Status.Message, installRefusedPrefix+"version 2.14.1 needs Kubernetes < 1.36.0-0")
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) == nil)

	// While the guest cluster can't be read, the install waits and the next
	// pass comes soon.
	r.K3sConfigPath, r.guest = filepath.Join(t.TempDir(), "missing.yaml"), nil
	setSpec(appv1alpha1.RancherManagerSpec{Installed: true, Edition: "community", Version: "2.15.3"})
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	r.K3sConfigPath, r.guest = k3sConfigPath, nil

	// A Rancher that someone else installed is left alone.
	handInstalled := it.createDeployment("cattle-system", "rancher")
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	assert.Equal(t, manager.Status.Message, installRefusedPrefix+"Rancher is already installed in this Kubernetes cluster")
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) == nil)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) == nil)

	// Cancelling the refused install clears its message, and the
	// InstalledElsewhere condition is True even though spec.installed is
	// false.
	assert.NilError(t, c.Patch(ctx, manager, client.RawPatch(client.Merge.Type(), []byte(`{"spec":{"installed":false}}`))))
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.Message, "")
	assert.Assert(t, apimeta.IsStatusConditionTrue(manager.Status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere))
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) == nil)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) == nil)

	// While the guest cluster can't be read, the condition keeps its value.
	r.K3sConfigPath, r.guest = filepath.Join(t.TempDir(), "missing.yaml"), nil
	manager = it.reconcile(requeueIdle)
	assert.Assert(t, apimeta.IsStatusConditionTrue(manager.Status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere))
	r.K3sConfigPath, r.guest = k3sConfigPath, nil

	// Once the Rancher is gone, the condition turns False.
	assert.NilError(t, c.Delete(ctx, handInstalled))
	manager = it.reconcile(requeueIdle)
	assert.Assert(t, apimeta.IsStatusConditionFalse(manager.Status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere))

	// While the guest cluster can't be read, a False condition keeps its
	// value too.
	r.K3sConfigPath, r.guest = filepath.Join(t.TempDir(), "missing.yaml"), nil
	manager = it.reconcile(requeueIdle)
	assert.Assert(t, apimeta.IsStatusConditionFalse(manager.Status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere))
	r.K3sConfigPath, r.guest = k3sConfigPath, nil

	// A compatible version installs cert-manager first.
	setSpec(appv1alpha1.RancherManagerSpec{Installed: true, Edition: "community", Version: "2.15.3"})
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseInstalling)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepCertManager)
	assert.Equal(t, manager.Status.Message, "")
	assert.Equal(t, manager.Status.HostAddress, "192.0.2.5")
	assert.Equal(t, manager.Status.URL, "https://rancher.192.0.2.5.sslip.io")
	assert.Equal(t, manager.Status.CertManager.Source, appv1alpha1.CertManagerSourceRDD)
	assert.Assert(t, apimeta.FindStatusCondition(manager.Status.Conditions, appv1alpha1.RancherManagerConditionInstalledElsewhere) == nil)
	assert.Assert(t, it.get(helmChartGVK, certManagerKey) != nil)
	assert.Assert(t, it.get(helmChartGVK, rancherKey) == nil)

	// Once the webhook is available, the rancher chart follows.
	webhook := it.createDeployment("cert-manager", "cert-manager-webhook")
	it.setAvailable(webhook, corev1.ConditionFalse)
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepCertManager)
	it.setAvailable(webhook, corev1.ConditionTrue)
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepRancher)
	rancher := it.get(helmChartGVK, rancherKey)
	assert.Assert(t, rancher != nil)
	version, _, _ := unstructured.NestedString(rancher.Object, "spec", "version")
	assert.Equal(t, version, "2.15.3")

	// A failed HelmChart shows in the status message, which clears when the
	// Failed condition goes away.
	assert.NilError(t, unstructured.SetNestedSlice(rancher.Object, []any{
		map[string]any{"type": "Failed", "status": "True", "message": "job failed"},
	}, "status", "conditions"))
	assert.NilError(t, c.Status().Update(ctx, rancher))
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Message, helmChartFailedPrefix+"rancher: job failed")
	unstructured.RemoveNestedField(rancher.Object, "status")
	assert.NilError(t, c.Status().Update(ctx, rancher))
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Message, "")

	// Rancher's deployment is available, but /ping doesn't answer yet.
	it.setAvailable(it.createDeployment("cattle-system", "rancher"), corev1.ConditionTrue)
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepWaitForRancher)

	// Rancher's settings and bootstrap Secret exist, but /ping still
	// doesn't answer.
	it.createSetting("server-url", "")
	it.createSetting("first-login", "true")
	assert.NilError(t, c.Create(ctx, &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Namespace: "cattle-system", Name: "bootstrap-secret"},
		Data:       map[string][]byte{"bootstrapPassword": []byte("s3cret")},
	}))
	manager = it.reconcile(requeueBusy)
	assert.Equal(t, manager.Status.Step, appv1alpha1.RancherManagerStepWaitForRancher)

	// Once /ping answers, the install completes.
	pingErr = nil
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseInstalled)
	assert.Equal(t, manager.Status.Step, "")
	assert.Assert(t, apimeta.IsStatusConditionTrue(manager.Status.Conditions, appv1alpha1.RancherManagerConditionReady))
	assert.Equal(t, manager.Status.BootstrapPassword, "s3cret")
	serverURL := it.get(settingGVK, client.ObjectKey{Name: "server-url"})
	assert.Equal(t, serverURL.Object["value"], "https://rancher.192.0.2.5.sslip.io")

	// The host's address matches the one in Rancher's hostname.
	assert.Equal(t, manager.Status.CurrentHostAddress, "192.0.2.5")
	assert.Assert(t, apimeta.IsStatusConditionFalse(manager.Status.Conditions, appv1alpha1.RancherManagerConditionHostAddressChanged))

	// A new host address is reported, and the hostname keeps the old one.
	r.lookupHostAddress = func(context.Context) (string, error) { return "192.0.2.9", nil }
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.CurrentHostAddress, "192.0.2.9")
	assert.Equal(t, manager.Status.HostAddress, "192.0.2.5")
	assert.Assert(t, apimeta.IsStatusConditionTrue(manager.Status.Conditions, appv1alpha1.RancherManagerConditionHostAddressChanged))

	// A failed lookup clears the current address, even when the lookup
	// returned one.
	r.lookupHostAddress = func(context.Context) (string, error) { return "192.0.2.9", errors.New("no route") }
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.CurrentHostAddress, "")
	changed := apimeta.FindStatusCondition(manager.Status.Conditions, appv1alpha1.RancherManagerConditionHostAddressChanged)
	assert.Equal(t, changed.Status, metav1.ConditionUnknown)
	assert.Assert(t, strings.Contains(changed.Message, "no route"), changed.Message)
	r.lookupHostAddress = func(context.Context) (string, error) { return "192.0.2.5", nil }

	// A stale cert-manager source, as after a reset of the guest cluster, is
	// decided anew.
	stale := manager.DeepCopy()
	stale.Status.CertManager.Source = appv1alpha1.CertManagerSourcePreexisting
	assert.NilError(t, c.Status().Update(ctx, stale))
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.CertManager.Source, appv1alpha1.CertManagerSourceRDD)

	// applyHelmChart leaves a HelmChart that rdd didn't create alone.
	foreign := &unstructured.Unstructured{Object: map[string]any{"spec": map[string]any{"chart": "theirs"}}}
	foreign.SetGroupVersionKind(helmChartGVK)
	foreign.SetNamespace("kube-system")
	foreign.SetName("foreign")
	assert.NilError(t, c.Create(ctx, foreign))
	desired, err := newHelmChart("foreign", "https://example.com", "ours", "1.0.0", "default", nil)
	assert.NilError(t, err)
	_, err = applyHelmChart(ctx, c, desired)
	assert.ErrorContains(t, err, "kube-system/foreign")
	foreign = it.get(helmChartGVK, client.ObjectKey{Namespace: "kube-system", Name: "foreign"})
	assert.Assert(t, foreign.GetLabels() == nil)
	assert.DeepEqual(t, foreign.Object["spec"], map[string]any{"chart": "theirs"})

	// After the first login, the status no longer shows the password.
	firstLogin := it.get(settingGVK, client.ObjectKey{Name: "first-login"})
	firstLogin.Object["value"] = "false"
	assert.NilError(t, c.Update(ctx, firstLogin))
	manager = it.reconcile(requeueIdle)
	assert.Equal(t, manager.Status.BootstrapPassword, "")
	assert.Assert(t, !strings.HasPrefix(manager.Status.Message, helmChartFailedPrefix))
}
