// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/Masterminds/semver/v3"

	admissionregistrationv1 "k8s.io/api/admissionregistration/v1"
	appsv1 "k8s.io/api/apps/v1"
	coordinationv1 "k8s.io/api/coordination/v1"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	utilruntime "k8s.io/apimachinery/pkg/util/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/app/guestclient"
)

const (
	// requeueBusy is the wait between passes while an install is in
	// progress or Rancher Manager isn't ready.
	requeueBusy = 5 * time.Second

	// guestRequestTimeout bounds each request to the guest's API server.
	guestRequestTimeout = 10 * time.Second

	// pingTimeout bounds each request to Rancher's /ping.
	pingTimeout = 5 * time.Second

	// installRefusedPrefix starts the status message that explains why rdd
	// doesn't start an install. A pass that starts the install, or that finds
	// spec.installed false, recognizes the message by this prefix and clears
	// it.
	installRefusedPrefix = "Cannot install Rancher Manager: "

	// helmChartFailedPrefix starts the status message that reports a failed
	// HelmChart. A later pass recognizes the message by this prefix and clears
	// it once the HelmCharts stop failing.
	helmChartFailedPrefix = "Helm chart failed: "

	// webhookDeployment is the cert-manager Deployment that has to be
	// available before Rancher's chart can create its Issuer.
	webhookDeployment = "cert-manager-webhook"
	// rancherDeployment is Rancher's Deployment in rancherNamespace.
	rancherDeployment = "rancher"
	// bootstrapSecret holds the password for Rancher's first login.
	bootstrapSecret = "bootstrap-secret"
)

// settingGVK is Rancher's Setting kind, which rdd reads and writes as
// unstructured objects.
var settingGVK = schema.GroupVersionKind{Group: "management.cattle.io", Version: "v3", Kind: "Setting"}

// guestScheme holds the types that the guest client reads and writes.
var guestScheme = newGuestScheme()

func newGuestScheme() *runtime.Scheme {
	scheme := runtime.NewScheme()
	utilruntime.Must(corev1.AddToScheme(scheme))
	utilruntime.Must(appsv1.AddToScheme(scheme))
	utilruntime.Must(admissionregistrationv1.AddToScheme(scheme))
	utilruntime.Must(coordinationv1.AddToScheme(scheme))
	utilruntime.Must(rbacv1.AddToScheme(scheme))
	return scheme
}

// errWaiting reports that an install step waits for an object in the guest
// cluster.
var errWaiting = errors.New("waiting")

// appReady reports whether the App runs with Kubernetes ready.
func appReady(app *appv1alpha1.App) bool {
	return apimeta.IsStatusConditionTrue(app.Status.Conditions, appv1alpha1.AppConditionRunning) &&
		apimeta.IsStatusConditionTrue(app.Status.Conditions, appv1alpha1.AppConditionKubernetesReady)
}

// rancherHostname returns Rancher's hostname for the host's address.
func rancherHostname(hostAddress string) string {
	return "rancher." + hostAddress + ".sslip.io"
}

// validateInstall returns why spec can't be installed, or "" when it can.
// It refuses a version whose entry in edition's downloaded chart index has
// no kubeVersion constraint, or has one that kubeVersion doesn't meet. A
// version missing from the index passes.
func validateInstall(spec appv1alpha1.RancherManagerSpec, releases []chartRelease, kubeVersion *semver.Version) string {
	if _, ok := chartRepo(spec.Edition); !ok {
		return fmt.Sprintf("unknown edition %q", spec.Edition)
	}
	if spec.Version == "" {
		return "no version given"
	}
	for _, release := range releases {
		if release.Version != spec.Version || satisfies(release.KubeVersion, kubeVersion) {
			continue
		}
		if release.KubeVersion == "" {
			return fmt.Sprintf("version %s doesn't name the Kubernetes versions that it supports", spec.Version)
		}
		return fmt.Sprintf("version %s needs Kubernetes %s", spec.Version, release.KubeVersion)
	}
	return ""
}

// reconcileInstall moves an install forward while spec.installed is true,
// and reports whether the next pass should come soon. While the phase is
// NotInstalled, owner and ownerErr are what findRancherOwner returned in
// this pass.
func (r *Reconciler) reconcileInstall(ctx context.Context, manager *appv1alpha1.RancherManager, kubeVersion *semver.Version, owner rancherOwner, ownerErr error) bool {
	log := logf.FromContext(ctx)
	status := &manager.Status

	if status.Phase == appv1alpha1.RancherManagerPhaseNotInstalled {
		started, retrySoon := r.startInstall(ctx, manager, kubeVersion, owner, ownerErr)
		if !started {
			return retrySoon
		}
	}
	if status.Phase != appv1alpha1.RancherManagerPhaseInstalling && status.Phase != appv1alpha1.RancherManagerPhaseInstalled {
		return false
	}

	step, failures, err := r.runInstallSteps(ctx, manager)
	if err != nil && !errors.Is(err, errWaiting) {
		log.V(1).Info("Cannot finish a Rancher Manager install step", "step", step, "err", err)
	}
	switch {
	case len(failures) > 0:
		status.Message = helmChartFailedPrefix + strings.Join(failures, "; ")
	case strings.HasPrefix(status.Message, helmChartFailedPrefix):
		status.Message = ""
	}

	if step == "" {
		status.Phase = appv1alpha1.RancherManagerPhaseInstalled
		status.Step = ""
		apimeta.SetStatusCondition(&status.Conditions, metav1.Condition{
			Type:               appv1alpha1.RancherManagerConditionReady,
			Status:             metav1.ConditionTrue,
			Reason:             "Available",
			Message:            "Rancher Manager answers at " + status.URL,
			ObservedGeneration: manager.Generation,
		})
		return false
	}
	if status.Phase == appv1alpha1.RancherManagerPhaseInstalling {
		status.Step = step
	}
	apimeta.SetStatusCondition(&status.Conditions, metav1.Condition{
		Type:               appv1alpha1.RancherManagerConditionReady,
		Status:             metav1.ConditionFalse,
		Reason:             step,
		Message:            "Install step " + step + " isn't done",
		ObservedGeneration: manager.Generation,
	})
	return true
}

// startInstall checks that spec can be installed and that nobody else
// installed Rancher in the guest cluster. owner and ownerErr hold what
// findRancherOwner returned in this pass. When both checks pass, it records
// the host's address and Rancher's URL and moves the phase to Installing. It
// reports whether the install started. When the install didn't start
// because the guest cluster couldn't be read, it also asks for the next pass
// to come soon.
//
// The InstalledElsewhere condition lets the GUI hide the Install form, but
// any client can still set spec.installed, so startInstall refuses a foreign
// Rancher too.
func (r *Reconciler) startInstall(ctx context.Context, manager *appv1alpha1.RancherManager, kubeVersion *semver.Version, owner rancherOwner, ownerErr error) (started, retrySoon bool) {
	status := &manager.Status
	if reason := validateInstall(manager.Spec, r.indexes[manager.Spec.Edition].releases, kubeVersion); reason != "" {
		status.Message = installRefusedPrefix + reason
		return false, false
	}
	if ownerErr != nil {
		return false, true
	}
	if owner == rancherForeign {
		status.Message = installRefusedPrefix + "Rancher is already installed in this Kubernetes cluster"
		return false, false
	}
	if strings.HasPrefix(status.Message, installRefusedPrefix) {
		status.Message = ""
	}
	if status.HostAddress == "" {
		address, err := r.lookupHostAddress(ctx)
		if err != nil {
			status.Message = installRefusedPrefix + "cannot find the host's address: " + err.Error()
			return false, false
		}
		status.HostAddress = address
		status.URL = "https://" + rancherHostname(address)
	}
	status.CertManager.KeptFor = nil
	status.Phase = appv1alpha1.RancherManagerPhaseInstalling
	logf.FromContext(ctx).Info("Installing Rancher Manager", "edition", manager.Spec.Edition, "version", manager.Spec.Version)
	return true, false
}

// checkInstalledElsewhere looks up who installed Rancher in the guest
// cluster, sets the InstalledElsewhere condition to True when someone else
// did and to False otherwise, and returns the owner. When the guest cluster
// can't be read, it leaves the condition alone and returns the error.
func (r *Reconciler) checkInstalledElsewhere(ctx context.Context, manager *appv1alpha1.RancherManager) (rancherOwner, error) {
	owner, err := r.findRancherOwner(ctx)
	if err != nil {
		logf.FromContext(ctx).V(1).Info("Cannot check for an installed Rancher", "err", err)
		return owner, err
	}
	condition := metav1.Condition{
		Type:               appv1alpha1.RancherManagerConditionInstalledElsewhere,
		Status:             metav1.ConditionFalse,
		Reason:             "NoForeignInstall",
		Message:            "This Kubernetes cluster doesn't have a Rancher that someone else installed",
		ObservedGeneration: manager.Generation,
	}
	if owner == rancherForeign {
		condition.Status = metav1.ConditionTrue
		condition.Reason = "ForeignInstall"
		condition.Message = "Rancher is already installed in this Kubernetes cluster"
	}
	apimeta.SetStatusCondition(&manager.Status.Conditions, condition)
	return owner, nil
}

// findRancherOwner looks up the rancher HelmChart and Rancher's Deployment in
// the guest cluster and returns who installed Rancher.
func (r *Reconciler) findRancherOwner(ctx context.Context) (rancherOwner, error) {
	if err := r.connectGuest(); err != nil {
		return rancherAbsent, err
	}
	chart, err := r.getHelmChart(ctx, rancherChartName)
	if err != nil {
		return rancherAbsent, err
	}
	var deployment appsv1.Deployment
	err = r.guest.Client().Get(ctx, client.ObjectKey{Namespace: rancherNamespace, Name: rancherDeployment}, &deployment)
	if err != nil && !apierrors.IsNotFound(err) {
		return rancherAbsent, err
	}
	return rancherOwnerOf(chart, err == nil), nil
}

// getHelmChart reads HelmChart kube-system/name from the guest cluster; it
// returns nil when the HelmChart is missing.
func (r *Reconciler) getHelmChart(ctx context.Context, name string) (*unstructured.Unstructured, error) {
	chart := &unstructured.Unstructured{}
	chart.SetGroupVersionKind(helmChartGVK)
	err := r.guest.Client().Get(ctx, client.ObjectKey{Namespace: metav1.NamespaceSystem, Name: name}, chart)
	if apierrors.IsNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return chart, nil
}

// runInstallSteps applies the HelmCharts for cert-manager and Rancher and
// waits for each to come up. Before Rancher's step, it also waits until
// cert-manager's webhook admits an Issuer. It returns the first step that
// isn't done, or "" once every step is. It also returns the failures of the
// HelmCharts that it applied, and the error that keeps the step waiting.
func (r *Reconciler) runInstallSteps(ctx context.Context, manager *appv1alpha1.RancherManager) (step string, failures []string, err error) {
	status := &manager.Status
	if err := r.connectGuest(); err != nil {
		return appv1alpha1.RancherManagerStepCertManager, nil, err
	}
	guest := r.guest.Client()

	step = appv1alpha1.RancherManagerStepCertManager
	// The guest cluster may have been reset since the last pass, so each pass
	// decides the source again.
	source, err := r.decideCertManagerSource(ctx)
	if err != nil {
		return step, nil, err
	}
	status.CertManager.Source = source
	if status.CertManager.Source == appv1alpha1.CertManagerSourceRDD {
		chart, err := certManagerChart()
		if err != nil {
			return step, nil, err
		}
		if err := applyAndWait(ctx, guest, chart, certManagerNamespace, webhookDeployment, &failures); err != nil {
			return step, failures, err
		}
	}
	if err := checkIssuerAdmitted(ctx, guest); err != nil {
		return step, failures, err
	}

	step = appv1alpha1.RancherManagerStepRancher
	chart, err := rancherChart(manager.Spec.Edition, manager.Spec.Version, rancherHostname(status.HostAddress))
	if err != nil {
		return step, failures, err
	}
	if err := applyAndWait(ctx, guest, chart, rancherNamespace, rancherDeployment, &failures); err != nil {
		return step, failures, err
	}

	step = appv1alpha1.RancherManagerStepWaitForRancher
	if err := r.pingRancher(ctx, status.URL); err != nil {
		return step, failures, err
	}
	if err := setServerURL(ctx, guest, status.URL); err != nil {
		return step, failures, err
	}
	password, err := bootstrapPassword(ctx, guest)
	if err != nil {
		return step, failures, err
	}
	status.BootstrapPassword = password
	return "", failures, nil
}

// connectGuest connects to the guest cluster on first use, and again
// whenever k3s.yaml changes.
func (r *Reconciler) connectGuest() error {
	if r.guest == nil {
		r.guest = guestclient.New(r.K3sConfigPath, guestScheme, guestRequestTimeout)
	}
	_, err := r.guest.Connect()
	return err
}

// decideCertManagerSource looks up the cert-manager HelmChart and CRD in the
// guest cluster and returns who installs cert-manager.
func (r *Reconciler) decideCertManagerSource(ctx context.Context) (appv1alpha1.CertManagerSource, error) {
	chart, err := r.getHelmChart(ctx, certManagerChartName)
	if err != nil {
		return "", err
	}
	_, err = r.guest.CRDs().Get(ctx, certManagerCRDName, metav1.GetOptions{})
	if err != nil && !apierrors.IsNotFound(err) {
		return "", err
	}
	return certManagerSource(chart, err == nil), nil
}

// issuerGVK is cert-manager's Issuer kind, which rdd dry-runs as an
// unstructured object.
var issuerGVK = schema.GroupVersionKind{Group: "cert-manager.io", Version: "v1", Kind: "Issuer"}

// checkIssuerAdmitted dry-runs the creation of an Issuer in kube-system. It
// returns nil when the API server would create the Issuer, and the API
// server's error otherwise.
//
// Rancher's chart creates an Issuer in cattle-system. Until cainjector writes
// the CA bundle into cert-manager's webhook configuration, the API server
// can't verify the webhook's certificate, so it rejects that Issuer.
// cainjector writes the bundle only once it leads, and that can happen after
// the webhook's Deployment is available. If the Issuer is rejected, Rancher's
// helm install fails, and helm-controller replaces the install Job with one
// that uninstalls the release and installs it again.
//
// The dry run uses kube-system because that namespace always exists. The
// cattle-system namespace doesn't exist yet when this check runs, because
// Rancher's install creates it and the install starts only after the check
// passes. The API server refuses to create anything in a namespace that
// doesn't exist, even in a dry run, and it refuses before the webhook sees
// the request. So a dry run in cattle-system would never test the webhook.
// The webhook's namespaceSelector skips only namespaces labelled
// cert-manager.io/disable-validation=true. The kube-system namespace doesn't
// have that label, so the webhook checks an Issuer there too.
func checkIssuerAdmitted(ctx context.Context, c client.Client) error {
	issuer := &unstructured.Unstructured{Object: map[string]any{
		"spec": map[string]any{"selfSigned": map[string]any{}},
	}}
	issuer.SetGroupVersionKind(issuerGVK)
	issuer.SetNamespace(metav1.NamespaceSystem)
	// A generated name can't collide with an Issuer that already exists.
	issuer.SetGenerateName("rdd-webhook-check-")
	return c.Create(ctx, issuer, client.DryRunAll)
}

// applyAndWait applies chart, adds its failure, if it has one, to failures,
// and returns errWaiting until Deployment namespace/name is available.
func applyAndWait(ctx context.Context, c client.Client, chart *unstructured.Unstructured, namespace, name string, failures *[]string) error {
	failure, err := applyHelmChart(ctx, c, chart)
	if err != nil {
		return err
	}
	if failure != "" {
		*failures = append(*failures, failure)
	}
	var deployment appsv1.Deployment
	if err := c.Get(ctx, client.ObjectKey{Namespace: namespace, Name: name}, &deployment); err != nil {
		if apierrors.IsNotFound(err) {
			return errWaiting
		}
		return err
	}
	for _, condition := range deployment.Status.Conditions {
		if condition.Type == appsv1.DeploymentAvailable && condition.Status == corev1.ConditionTrue {
			return nil
		}
	}
	return errWaiting
}

// getSetting reads Rancher's Setting name. It returns errWaiting while
// Rancher hasn't created the Setting, or its CRD, yet.
func getSetting(ctx context.Context, c client.Client, name string) (*unstructured.Unstructured, error) {
	setting := &unstructured.Unstructured{}
	setting.SetGroupVersionKind(settingGVK)
	err := c.Get(ctx, client.ObjectKey{Name: name}, setting)
	if apierrors.IsNotFound(err) || apimeta.IsNoMatchError(err) {
		return nil, errWaiting
	}
	return setting, err
}

// setServerURL sets Rancher's server-url Setting to url when it is empty.
// Rancher's node agents, including those on the CAPI node VMs, register at
// that URL.
func setServerURL(ctx context.Context, c client.Client, url string) error {
	setting, err := getSetting(ctx, c, "server-url")
	if err != nil {
		return err
	}
	if value, _ := setting.Object["value"].(string); value != "" {
		return nil
	}
	patch := fmt.Appendf(nil, `{"value":%q}`, url)
	return c.Patch(ctx, setting, client.RawPatch(types.MergePatchType, patch))
}

// bootstrapPassword returns the password for Rancher's first login while
// the first-login Setting is "true", and "" after the first login.
func bootstrapPassword(ctx context.Context, c client.Client) (string, error) {
	setting, err := getSetting(ctx, c, "first-login")
	if err != nil {
		return "", err
	}
	value, _ := setting.Object["value"].(string)
	if value == "" {
		value, _ = setting.Object["default"].(string)
	}
	if value != "true" {
		return "", nil
	}
	var secret corev1.Secret
	if err := c.Get(ctx, client.ObjectKey{Namespace: rancherNamespace, Name: bootstrapSecret}, &secret); err != nil {
		if apierrors.IsNotFound(err) {
			return "", errWaiting
		}
		return "", err
	}
	return string(secret.Data["bootstrapPassword"]), nil
}

// checkHostAddress looks up the host's address and writes it to
// status.currentHostAddress. It sets the HostAddressChanged condition to
// True when that address differs from status.hostAddress, the address in
// Rancher's hostname, and to Unknown when the lookup fails.
func (r *Reconciler) checkHostAddress(ctx context.Context, manager *appv1alpha1.RancherManager) {
	status := &manager.Status
	condition := metav1.Condition{
		Type:               appv1alpha1.RancherManagerConditionHostAddressChanged,
		ObservedGeneration: manager.Generation,
	}
	address, err := r.lookupHostAddress(ctx)
	if err != nil {
		address = ""
	}
	status.CurrentHostAddress = address
	switch {
	case err != nil:
		condition.Status = metav1.ConditionUnknown
		condition.Reason = "LookupFailed"
		condition.Message = "Cannot find the host's address: " + err.Error()
	case address != status.HostAddress:
		condition.Status = metav1.ConditionTrue
		condition.Reason = "AddressChanged"
		condition.Message = fmt.Sprintf("Rancher Manager's URL contains host address %s, but the host's address is now %s", status.HostAddress, address)
	default:
		condition.Status = metav1.ConditionFalse
		condition.Reason = "AddressUnchanged"
		condition.Message = "The host's address is still " + address
	}
	apimeta.SetStatusCondition(&status.Conditions, condition)
}

// primaryHostAddress returns the host's IPv4 address on its default route.
// Connecting a UDP socket only picks the route; it doesn't send a packet.
// 192.0.2.1 is a documentation address (RFC 5737).
func primaryHostAddress(ctx context.Context) (string, error) {
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "udp4", "192.0.2.1:9")
	if err != nil {
		return "", err
	}
	defer conn.Close()
	addr, ok := conn.LocalAddr().(*net.UDPAddr)
	if !ok {
		return "", fmt.Errorf("unexpected local address %v", conn.LocalAddr())
	}
	return addr.IP.String(), nil
}

// pingHTTPClient skips TLS verification because Rancher serves a
// self-signed certificate. The probe doesn't send credentials and reads only
// "pong", so a server that impersonates Rancher doesn't learn anything.
var pingHTTPClient = &http.Client{
	Timeout: pingTimeout,
	Transport: &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, //nolint:gosec // see pingHTTPClient
	},
}

// pingRancherOverHTTPS returns nil when Rancher's /ping at url answers
// "pong".
func pingRancherOverHTTPS(ctx context.Context, url string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url+"/ping", http.NoBody)
	if err != nil {
		return err
	}
	resp, err := pingHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK || strings.TrimSpace(string(body)) != "pong" {
		return fmt.Errorf("%s/ping answered %s without \"pong\"", url, resp.Status)
	}
	return nil
}
