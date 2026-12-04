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
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"gotest.tools/v3/assert"

	corev1 "k8s.io/api/core/v1"
	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	apiextensionsclientset "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/yaml"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/crds"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/testapiserver"
)

const testIcon = `<svg xmlns="http://www.w3.org/2000/svg"/>`

// testUIExtensionFiles returns a staged UI extension.
func testUIExtensionFiles() fstest.MapFS {
	return fstest.MapFS{
		"plugin/package.json": {Data: []byte(`{"name": "rancher-desktop", "description": "Lima VMs", "version": "0.1.0", "main": "rancher-desktop-0.1.0.umd.min.js"}`)},
		"metadata.json":       {Data: []byte(`{"catalog.cattle.io/display-name": "Rancher Desktop", "catalog.cattle.io/ui-extensions-version": ">= 3.0.0 < 4.0.0", "rancherdesktop.io/content-hash": "abc"}`)},
		"icon.svg":            {Data: []byte(testIcon)},
	}
}

func TestNewUIPlugin(t *testing.T) {
	ext, err := readUIExtension(testUIExtensionFiles())
	assert.NilError(t, err)
	endpoint := "http://host.rancher-desktop.internal:9092/capi/uiextension"
	plugin := newUIPlugin(ext, endpoint)
	assert.Equal(t, plugin.GetAPIVersion(), "catalog.cattle.io/v1")
	assert.Equal(t, plugin.GetKind(), "UIPlugin")
	assert.Equal(t, plugin.GetNamespace(), "cattle-ui-plugin-system")
	assert.Equal(t, plugin.GetName(), "rancher-desktop")
	assert.DeepEqual(t, plugin.Object["spec"], map[string]any{
		"plugin": map[string]any{
			"name":     "rancher-desktop",
			"version":  "0.1.0",
			"endpoint": endpoint,
			"noCache":  false,
			"metadata": map[string]any{
				"catalog.cattle.io/display-name":          "Rancher Desktop",
				"catalog.cattle.io/ui-extensions-version": ">= 3.0.0 < 4.0.0",
				"rancherdesktop.io/content-hash":          "abc",
			},
		},
	})
}

func TestReadUIExtensionRejectsPackageWithoutVersion(t *testing.T) {
	files := testUIExtensionFiles()
	files["plugin/package.json"] = &fstest.MapFile{Data: []byte(`{"name": "rancher-desktop"}`)}
	_, err := readUIExtension(files)
	assert.ErrorContains(t, err, "lacks a name or version")
}

// unpackChart returns the entries of a chart archive by name.
func unpackChart(t *testing.T, archive []byte) map[string]string {
	t.Helper()
	gz, err := gzip.NewReader(bytes.NewReader(archive))
	assert.NilError(t, err)
	// The gzip header stores the modification time in whole seconds. So
	// TestNewUIChart's two builds match even when newUIChart sets the time,
	// and only this check catches it.
	assert.Assert(t, gz.Header.ModTime.IsZero(), "the gzip header has modification time %v", gz.Header.ModTime)
	tr := tar.NewReader(gz)
	entries := map[string]string{}
	for {
		header, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		assert.NilError(t, err)
		data, err := io.ReadAll(tr)
		assert.NilError(t, err)
		entries[header.Name] = string(data)
	}
	return entries
}

func TestNewUIChart(t *testing.T) {
	ext, err := readUIExtension(testUIExtensionFiles())
	assert.NilError(t, err)
	archive, err := newUIChart(ext)
	assert.NilError(t, err)
	again, err := newUIChart(ext)
	assert.NilError(t, err)
	assert.Assert(t, bytes.Equal(archive, again), "two builds of the chart differ")

	entries := unpackChart(t, archive)
	assert.Equal(t, len(entries), 2)
	assert.Equal(t, entries["rancher-desktop/templates/uiplugin.yaml"], "{{ toYaml .Values.uiPlugin }}\n")

	var chart struct {
		APIVersion  string            `json:"apiVersion"`
		Name        string            `json:"name"`
		Version     string            `json:"version"`
		Description string            `json:"description"`
		Icon        string            `json:"icon"`
		Annotations map[string]string `json:"annotations"`
	}
	assert.NilError(t, yaml.UnmarshalStrict([]byte(entries["rancher-desktop/Chart.yaml"]), &chart))
	assert.Equal(t, chart.APIVersion, "v2")
	assert.Equal(t, chart.Name, "rancher-desktop")
	assert.Equal(t, chart.Version, "0.1.0")
	assert.Equal(t, chart.Description, "Lima VMs")
	icon, ok := strings.CutPrefix(chart.Icon, "data:image/svg+xml;base64,")
	assert.Assert(t, ok, "icon %q is not an SVG data URL", chart.Icon)
	decoded, err := base64.StdEncoding.DecodeString(icon)
	assert.NilError(t, err)
	assert.Equal(t, string(decoded), testIcon)
	assert.DeepEqual(t, chart.Annotations, map[string]string{
		"catalog.cattle.io/display-name":          "Rancher Desktop",
		"catalog.cattle.io/ui-extensions-version": ">= 3.0.0 < 4.0.0",
		"rancherdesktop.io/content-hash":          "abc",
	})
}

func TestNewUIHelmChart(t *testing.T) {
	ext, err := readUIExtension(testUIExtensionFiles())
	assert.NilError(t, err)
	endpoint := "http://host.rancher-desktop.internal:9092/capi/uiextension"
	helmChart, err := newUIHelmChart(ext, endpoint)
	assert.NilError(t, err)
	assert.Equal(t, helmChart.GetAPIVersion(), "helm.cattle.io/v1")
	assert.Equal(t, helmChart.GetKind(), "HelmChart")
	assert.Equal(t, helmChart.GetNamespace(), "cattle-ui-plugin-system")
	assert.Equal(t, helmChart.GetName(), "rancher-desktop")

	spec := helmChart.Object["spec"].(map[string]any)
	assert.Equal(t, spec["targetNamespace"], "cattle-ui-plugin-system")
	archive, err := newUIChart(ext)
	assert.NilError(t, err)
	assert.Equal(t, spec["chartContent"], base64.StdEncoding.EncodeToString(archive))
	var values map[string]any
	assert.NilError(t, yaml.Unmarshal([]byte(spec["valuesContent"].(string)), &values))
	assert.DeepEqual(t, values, map[string]any{"uiPlugin": newUIPlugin(ext, endpoint).Object})
}

func TestUIExtensionURL(t *testing.T) {
	got, err := uiExtensionURL("http://localhost:9092/")
	assert.NilError(t, err)
	assert.Equal(t, got, "http://host.rancher-desktop.internal:9092/capi/uiextension")

	_, err = uiExtensionURL("")
	assert.ErrorIs(t, err, errUIPluginPending)
}

func TestReconcileUIPlugin(t *testing.T) {
	env := testapiserver.Start(t)
	ctx := t.Context()
	clientset, err := apiextensionsclientset.NewForConfig(env.Config)
	assert.NilError(t, err)
	guestCRDs := clientset.ApiextensionsV1().CustomResourceDefinitions()
	k3sConfigPath := filepath.Join(t.TempDir(), "k3s.yaml")
	assert.NilError(t, os.WriteFile(k3sConfigPath, guestKubeConfig(t, env), 0o600))

	saved := uiExtensionFiles
	uiExtensionFiles = testUIExtensionFiles()
	t.Cleanup(func() { uiExtensionFiles = saved })
	passthroughEndpoint := "http://localhost:9092/"
	r := &Reconciler{K3sConfigPath: k3sConfigPath, lookupPassthroughEndpoint: func(context.Context) (string, error) {
		return passthroughEndpoint, nil
	}}
	assert.NilError(t, r.connectGuest())
	guest := r.guest.Client()

	// Without Rancher's UIPlugin CRD there is nothing to do.
	assert.NilError(t, r.reconcileUIPlugin(ctx))

	for _, crd := range []*apiextensionsv1.CustomResourceDefinition{
		standInCRD(uiPluginGVK.Group, uiPluginGVK.Version, uiPluginGVK.Kind, "uiplugins"),
		standInCRD(helmChartGVK.Group, helmChartGVK.Version, helmChartGVK.Kind, "helmcharts"),
	} {
		_, err := guestCRDs.Create(ctx, crd, metav1.CreateOptions{})
		assert.NilError(t, err)
		assert.NilError(t, crds.WaitEstablished(ctx, guestCRDs, crd.Name, time.Minute))
	}

	// Rancher hasn't created the namespace yet.
	assert.ErrorIs(t, r.reconcileUIPlugin(ctx), errUIPluginPending)

	namespace := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: uiPluginNamespace}}
	assert.NilError(t, guest.Create(ctx, namespace))
	assert.NilError(t, r.reconcileUIPlugin(ctx))
	ext, err := readUIExtension(uiExtensionFiles)
	assert.NilError(t, err)
	getHelmChart := func() *unstructured.Unstructured {
		t.Helper()
		helmChart := &unstructured.Unstructured{}
		helmChart.SetGroupVersionKind(helmChartGVK)
		assert.NilError(t, guest.Get(ctx, client.ObjectKey{Namespace: uiPluginNamespace, Name: "rancher-desktop"}, helmChart))
		return helmChart
	}
	assertSpec := func(helmChart *unstructured.Unstructured, endpoint string) {
		t.Helper()
		want, err := newUIHelmChart(ext, endpoint)
		assert.NilError(t, err)
		assert.DeepEqual(t, helmChart.Object["spec"], want.Object["spec"])
	}
	created := getHelmChart()
	assertSpec(created, "http://host.rancher-desktop.internal:9092/capi/uiextension")

	// A second pass leaves the HelmChart alone.
	assert.NilError(t, r.reconcileUIPlugin(ctx))
	assert.Equal(t, getHelmChart().GetResourceVersion(), created.GetResourceVersion())

	// A new passthrough port updates the HelmChart.
	passthroughEndpoint = "http://localhost:9093/"
	assert.NilError(t, r.reconcileUIPlugin(ctx))
	updated := getHelmChart()
	assert.Assert(t, updated.GetResourceVersion() != created.GetResourceVersion())
	assertSpec(updated, "http://host.rancher-desktop.internal:9093/capi/uiextension")

	// Without a namespace controller, the deleted namespace stays in the
	// Terminating phase.
	assert.NilError(t, guest.Delete(ctx, namespace))
	assert.NilError(t, guest.Get(ctx, client.ObjectKeyFromObject(namespace), namespace))
	assert.Assert(t, namespace.DeletionTimestamp != nil)
	err = r.reconcileUIPlugin(ctx)
	assert.ErrorIs(t, err, errUIPluginPending)
	assert.ErrorContains(t, err, "being deleted")
}
