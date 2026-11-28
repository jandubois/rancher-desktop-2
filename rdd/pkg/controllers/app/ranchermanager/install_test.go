// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"testing"

	"github.com/Masterminds/semver/v3"
	"gotest.tools/v3/assert"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

func TestHelmCharts(t *testing.T) {
	certManager, err := certManagerChart()
	assert.NilError(t, err)
	community, err := rancherChart(appv1alpha1.RancherManagerEditionCommunity, "2.15.3", "rancher.192.0.2.5.sslip.io")
	assert.NilError(t, err)
	prime, err := rancherChart(appv1alpha1.RancherManagerEditionPrime, "2.15.4", "rancher.192.0.2.5.sslip.io")
	assert.NilError(t, err)
	_, err = rancherChart("other", "2.15.3", "rancher.192.0.2.5.sslip.io")
	assert.ErrorContains(t, err, "unknown edition")

	rancherValues := "hostname: rancher.192.0.2.5.sslip.io\nreplicas: 1\n"
	tests := []struct {
		chart *unstructured.Unstructured
		name  string
		spec  map[string]any
	}{
		{certManager, "cert-manager", map[string]any{
			"repo": "https://charts.jetstack.io", "chart": "cert-manager", "version": "v1.21.3",
			"targetNamespace": "cert-manager", "createNamespace": true, "valuesContent": "crds:\n  enabled: true\nglobal:\n  leaderElection:\n    namespace: cert-manager\n",
		}},
		{community, "rancher", map[string]any{
			"repo": "https://releases.rancher.com/server-charts/latest", "chart": "rancher", "version": "2.15.3",
			"targetNamespace": "cattle-system", "createNamespace": true, "valuesContent": rancherValues,
		}},
		{prime, "rancher", map[string]any{
			"repo": "https://charts.rancher.com/server-charts/prime", "chart": "rancher", "version": "2.15.4",
			"targetNamespace": "cattle-system", "createNamespace": true, "valuesContent": rancherValues,
		}},
	}
	for _, tt := range tests {
		assert.Equal(t, tt.chart.GetAPIVersion(), "helm.cattle.io/v1")
		assert.Equal(t, tt.chart.GetKind(), "HelmChart")
		assert.Equal(t, tt.chart.GetNamespace(), "kube-system")
		assert.Equal(t, tt.chart.GetName(), tt.name)
		assert.DeepEqual(t, tt.chart.GetLabels(), map[string]string{"rancherdesktop.io/managed-by": "rancher-manager"})
		assert.DeepEqual(t, tt.chart.Object["spec"], tt.spec)
	}
}

func TestCertManagerSource(t *testing.T) {
	ours := &unstructured.Unstructured{}
	ours.SetLabels(map[string]string{managedByLabel: managedByValue})
	theirs := &unstructured.Unstructured{}
	tests := []struct {
		name      string
		chart     *unstructured.Unstructured
		crdExists bool
		want      appv1alpha1.CertManagerSource
	}{
		{"our HelmChart", ours, true, appv1alpha1.CertManagerSourceRDD},
		{"someone else's HelmChart", theirs, false, appv1alpha1.CertManagerSourcePreexisting},
		{"CRD without HelmChart", nil, true, appv1alpha1.CertManagerSourcePreexisting},
		{"nothing installed", nil, false, appv1alpha1.CertManagerSourceRDD},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, certManagerSource(tt.chart, tt.crdExists), tt.want)
		})
	}
}

func TestRancherOwnerOf(t *testing.T) {
	ours := &unstructured.Unstructured{}
	ours.SetLabels(map[string]string{managedByLabel: managedByValue})
	theirs := &unstructured.Unstructured{}
	tests := []struct {
		name             string
		chart            *unstructured.Unstructured
		deploymentExists bool
		want             rancherOwner
	}{
		{"our HelmChart", ours, true, rancherOurs},
		{"someone else's HelmChart", theirs, false, rancherForeign},
		{"Deployment without HelmChart", nil, true, rancherForeign},
		{"nothing installed", nil, false, rancherAbsent},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, rancherOwnerOf(tt.chart, tt.deploymentExists), tt.want)
		})
	}
}

func TestValidateInstall(t *testing.T) {
	releases, err := parseIndex([]byte(testIndex))
	assert.NilError(t, err)
	kubeVersion := semver.MustParse("1.36.6")
	community := appv1alpha1.RancherManagerEditionCommunity
	tests := []struct {
		name string
		spec appv1alpha1.RancherManagerSpec
		want string
	}{
		{"compatible", appv1alpha1.RancherManagerSpec{Edition: community, Version: "2.15.3"}, ""},
		{"not in the index", appv1alpha1.RancherManagerSpec{Edition: community, Version: "2.16.1"}, ""},
		{"incompatible", appv1alpha1.RancherManagerSpec{Edition: community, Version: "2.14.1"}, "version 2.14.1 needs Kubernetes < 1.36.0-0"},
		{"no kubeVersion", appv1alpha1.RancherManagerSpec{Edition: community, Version: "2.5.17"}, "version 2.5.17 doesn't name the Kubernetes versions that it supports"},
		{"no version", appv1alpha1.RancherManagerSpec{Edition: community}, "no version given"},
		{"no edition", appv1alpha1.RancherManagerSpec{Version: "2.15.3"}, `unknown edition ""`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, validateInstall(tt.spec, releases, kubeVersion), tt.want)
		})
	}
}
