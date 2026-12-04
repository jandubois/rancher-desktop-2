// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package capi

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"

	corev1 "k8s.io/api/core/v1"
	apiequality "k8s.io/apimachinery/pkg/api/equality"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/yaml"
)

const (
	// uiExtensionEndpoint is the passthrough endpoint that serves the Rancher
	// UI extension, at /capi/uiextension/ on the passthrough server.
	uiExtensionEndpoint = "uiextension"

	// uiPluginCRDName is Rancher's UIPlugin CRD. Its presence in the guest
	// cluster tells us that Rancher is installed there.
	uiPluginCRDName = "uiplugins.catalog.cattle.io"

	// uiPluginNamespace is the only namespace in which Rancher looks for
	// UIPlugins. Rancher creates it.
	uiPluginNamespace = "cattle-ui-plugin-system"

	// uiExtensionHost is the name under which pods in the guest cluster reach
	// the host, where the passthrough server listens.
	uiExtensionHost = "host.rancher-desktop.internal"
)

var uiPluginGVK = schema.GroupVersionKind{Group: "catalog.cattle.io", Version: "v1", Kind: "UIPlugin"}

// uiExtensionFiles holds the staged Rancher UI extension, which consists of
// files.txt, icon.svg, metadata.json and plugin/. It is nil when rdd was
// built without the with_uiextension tag, and then the controller neither
// serves the extension nor installs a UIPlugin.
var uiExtensionFiles fs.FS

// errUIPluginPending means rdd cannot install the UI extension yet, and a
// later pass should try again.
var errUIPluginPending = errors.New("the UI extension cannot be installed yet")

// helmChartGVK is k3s's HelmChart kind. rdd doesn't import Go types for it,
// so it writes HelmCharts as unstructured objects.
var helmChartGVK = schema.GroupVersionKind{Group: "helm.cattle.io", Version: "v1", Kind: "HelmChart"}

// uiExtension holds what rdd reads from the staged UI extension.
type uiExtension struct {
	name        string
	version     string
	description string
	// metadata holds the annotations of metadata.json.
	metadata map[string]any
	// icon holds icon.svg.
	icon []byte
}

// readUIExtension reads the staged UI extension in files.
func readUIExtension(files fs.FS) (*uiExtension, error) {
	data, err := fs.ReadFile(files, "plugin/package.json")
	if err != nil {
		return nil, fmt.Errorf("read the UI extension's package.json: %w", err)
	}
	var pkg struct {
		Name        string `json:"name"`
		Version     string `json:"version"`
		Description string `json:"description"`
	}
	if err := json.Unmarshal(data, &pkg); err != nil {
		return nil, fmt.Errorf("parse the UI extension's package.json: %w", err)
	}
	if pkg.Name == "" || pkg.Version == "" {
		return nil, errors.New("the UI extension's package.json lacks a name or version")
	}
	data, err = fs.ReadFile(files, "metadata.json")
	if err != nil {
		return nil, fmt.Errorf("read the UI extension's metadata.json: %w", err)
	}
	// The metadata holds a hash of the extension's content, so a rebuilt
	// extension changes the UIPlugin's spec and with it the generation.
	// Rancher fetches the files again only when the generation changes.
	var metadata map[string]any
	if err := json.Unmarshal(data, &metadata); err != nil {
		return nil, fmt.Errorf("parse the UI extension's metadata.json: %w", err)
	}
	icon, err := fs.ReadFile(files, "icon.svg")
	if err != nil {
		return nil, fmt.Errorf("read the UI extension's icon.svg: %w", err)
	}
	return &uiExtension{
		name:        pkg.Name,
		version:     pkg.Version,
		description: pkg.Description,
		metadata:    metadata,
		icon:        icon,
	}, nil
}

// newUIPlugin builds the UIPlugin that points Rancher at ext, served at
// endpoint. Rancher indexes plugins by spec.plugin.name but updates their
// status by metadata.name, so both are the package name.
func newUIPlugin(ext *uiExtension, endpoint string) *unstructured.Unstructured {
	plugin := &unstructured.Unstructured{}
	plugin.SetGroupVersionKind(uiPluginGVK)
	plugin.SetNamespace(uiPluginNamespace)
	plugin.SetName(ext.name)
	plugin.Object["spec"] = map[string]any{
		"plugin": map[string]any{
			"name":     ext.name,
			"version":  ext.version,
			"endpoint": endpoint,
			"noCache":  false,
			"metadata": ext.metadata,
		},
	}
	return plugin
}

// uiChartTemplate renders the UIPlugin held in the chart's values.
const uiChartTemplate = "{{ toYaml .Values.uiPlugin }}\n"

// newUIChart builds the Helm chart archive that installs the UIPlugin.
// Rancher's Extensions page takes an extension's icon and display name only
// from the Helm App of the same name and namespace as its UIPlugin, and
// Rancher creates such an App for every Helm release. So the chart has the
// icon, the display name and the description, and the UIPlugin comes from
// the chart's values. newUIChart returns the same archive for the same ext,
// so the HelmChart's chartContent changes only when ext does.
func newUIChart(ext *uiExtension) ([]byte, error) {
	annotations := map[string]string{}
	for key, value := range ext.metadata {
		if s, ok := value.(string); ok {
			annotations[key] = s
		}
	}
	chart := map[string]any{
		"apiVersion":  "v2",
		"name":        ext.name,
		"version":     ext.version,
		"icon":        "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(ext.icon),
		"annotations": annotations,
	}
	if ext.description != "" {
		chart["description"] = ext.description
	}
	chartYAML, err := yaml.Marshal(chart)
	if err != nil {
		return nil, fmt.Errorf("marshal Chart.yaml: %w", err)
	}

	var buf bytes.Buffer
	// gzip.NewWriter leaves the file name and modification time out of the
	// gzip header, and the tar headers below leave ModTime zero.
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	entries := []struct {
		name string
		data []byte
	}{
		{ext.name + "/Chart.yaml", chartYAML},
		{ext.name + "/templates/uiplugin.yaml", []byte(uiChartTemplate)},
	}
	for _, entry := range entries {
		header := &tar.Header{
			Typeflag: tar.TypeReg,
			Name:     entry.name,
			Mode:     0o644,
			Size:     int64(len(entry.data)),
			Format:   tar.FormatPAX,
		}
		if err := tw.WriteHeader(header); err != nil {
			return nil, fmt.Errorf("write %s: %w", entry.name, err)
		}
		if _, err := tw.Write(entry.data); err != nil {
			return nil, fmt.Errorf("write %s: %w", entry.name, err)
		}
	}
	if err := tw.Close(); err != nil {
		return nil, fmt.Errorf("close the chart archive: %w", err)
	}
	if err := gz.Close(); err != nil {
		return nil, fmt.Errorf("compress the chart archive: %w", err)
	}
	return buf.Bytes(), nil
}

// newUIHelmChart builds the k3s HelmChart that installs the chart of ext,
// with a UIPlugin that points at endpoint. helm-controller names the Helm
// release after the HelmChart, and Rancher names the release's App after the
// release. So the HelmChart takes the UIPlugin's name, the package name.
//
// The HelmChart is in uiPluginNamespace, not in kube-system with k3s's own
// HelmCharts, so that uninstalling Rancher deletes it along with that
// namespace. k3s's helm-controller handles HelmCharts in every namespace.
func newUIHelmChart(ext *uiExtension, endpoint string) (*unstructured.Unstructured, error) {
	archive, err := newUIChart(ext)
	if err != nil {
		return nil, err
	}
	values, err := yaml.Marshal(map[string]any{"uiPlugin": newUIPlugin(ext, endpoint).Object})
	if err != nil {
		return nil, fmt.Errorf("marshal the chart's values: %w", err)
	}
	helmChart := &unstructured.Unstructured{}
	helmChart.SetGroupVersionKind(helmChartGVK)
	helmChart.SetNamespace(uiPluginNamespace)
	helmChart.SetName(ext.name)
	helmChart.Object["spec"] = map[string]any{
		"chartContent":    base64.StdEncoding.EncodeToString(archive),
		"targetNamespace": uiPluginNamespace,
		"valuesContent":   string(values),
	}
	return helmChart, nil
}

// uiExtensionURL returns the URL at which pods in the guest cluster reach the
// extension. passthroughEndpoint is the passthrough server's URL on the host.
// uiExtensionURL keeps only its port, because pods reach the host under
// uiExtensionHost.
func uiExtensionURL(passthroughEndpoint string) (string, error) {
	if passthroughEndpoint == "" {
		return "", fmt.Errorf("%w: the passthrough endpoint %s/%s is not registered", errUIPluginPending, controllerName, uiExtensionEndpoint)
	}
	u, err := url.Parse(passthroughEndpoint)
	if err != nil {
		return "", fmt.Errorf("parse the passthrough endpoint %q: %w", passthroughEndpoint, err)
	}
	if u.Port() == "" {
		return "", fmt.Errorf("the passthrough endpoint %q has no port", passthroughEndpoint)
	}
	return fmt.Sprintf("http://%s:%s/%s/%s", uiExtensionHost, u.Port(), controllerName, uiExtensionEndpoint), nil
}

// reconcileUIPlugin creates or updates the HelmChart that installs the
// UIPlugin for the embedded UI extension when the guest cluster runs Rancher.
//
// Rancher's Extensions page can uninstall the extension. That removes the
// Helm release and the UIPlugin but leaves the HelmChart unchanged.
// helm-controller doesn't watch the release, and reconcileUIPlugin compares
// only the HelmChart, so neither of them installs the extension again. It
// stays uninstalled until rdd writes a changed HelmChart, such as for a
// rebuilt extension.
func (r *Reconciler) reconcileUIPlugin(ctx context.Context) error {
	if uiExtensionFiles == nil || r.lookupPassthroughEndpoint == nil {
		return nil
	}
	if _, err := r.guest.CRDs().Get(ctx, uiPluginCRDName, metav1.GetOptions{}); err != nil {
		if apierrors.IsNotFound(err) {
			// Without Rancher there is nothing to register with.
			return nil
		}
		return fmt.Errorf("look up the UIPlugin CRD: %w", err)
	}
	var namespace corev1.Namespace
	if err := r.guest.Client().Get(ctx, client.ObjectKey{Name: uiPluginNamespace}, &namespace); err != nil {
		if apierrors.IsNotFound(err) {
			return fmt.Errorf("%w: namespace %s does not exist", errUIPluginPending, uiPluginNamespace)
		}
		return fmt.Errorf("get namespace %s: %w", uiPluginNamespace, err)
	}
	// Uninstalling Rancher deletes the namespace, and the API server refuses
	// to create objects in a namespace that is being deleted.
	if namespace.DeletionTimestamp != nil {
		return fmt.Errorf("%w: namespace %s is being deleted", errUIPluginPending, uiPluginNamespace)
	}

	passthroughEndpoint, err := r.lookupPassthroughEndpoint(ctx)
	if err != nil {
		return fmt.Errorf("look up the passthrough endpoint: %w", err)
	}
	endpoint, err := uiExtensionURL(passthroughEndpoint)
	if err != nil {
		return err
	}
	ext, err := readUIExtension(uiExtensionFiles)
	if err != nil {
		return err
	}
	desired, err := newUIHelmChart(ext, endpoint)
	if err != nil {
		return err
	}

	existing := &unstructured.Unstructured{}
	existing.SetGroupVersionKind(helmChartGVK)
	if err := r.guest.Client().Get(ctx, client.ObjectKeyFromObject(desired), existing); err != nil {
		if !apierrors.IsNotFound(err) {
			return fmt.Errorf("get HelmChart %s/%s: %w", desired.GetNamespace(), desired.GetName(), err)
		}
		if err := r.guest.Client().Create(ctx, desired); err != nil {
			return fmt.Errorf("create HelmChart %s/%s: %w", desired.GetNamespace(), desired.GetName(), err)
		}
		logf.FromContext(ctx).Info("Created HelmChart in the guest cluster", "namespace", desired.GetNamespace(), "name", desired.GetName(), "endpoint", endpoint)
		return nil
	}

	// Compare only the fields that we set, so that fields that the API server
	// or helm-controller fill in don't cause a write on every pass.
	desiredSpec, _, _ := unstructured.NestedMap(desired.Object, "spec")
	existingSpec, _, _ := unstructured.NestedMap(existing.Object, "spec")
	changed := false
	for key, value := range desiredSpec {
		if !apiequality.Semantic.DeepEqual(existingSpec[key], value) {
			changed = true
			break
		}
	}
	if !changed {
		return nil
	}
	if existingSpec == nil {
		existingSpec = map[string]any{}
	}
	for key, value := range desiredSpec {
		existingSpec[key] = value
	}
	if err := unstructured.SetNestedMap(existing.Object, existingSpec, "spec"); err != nil {
		return fmt.Errorf("set HelmChart spec: %w", err)
	}
	if err := r.guest.Client().Update(ctx, existing); err != nil {
		return fmt.Errorf("update HelmChart %s/%s: %w", existing.GetNamespace(), existing.GetName(), err)
	}
	logf.FromContext(ctx).Info("Updated HelmChart in the guest cluster", "namespace", existing.GetNamespace(), "name", existing.GetName(), "endpoint", endpoint)
	return nil
}
