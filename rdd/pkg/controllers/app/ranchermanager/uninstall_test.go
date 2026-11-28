// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"path/filepath"
	"testing"

	"gotest.tools/v3/assert"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	capiv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/capi/v1alpha1"
)

func TestRancherGroup(t *testing.T) {
	tests := []struct {
		group string
		want  bool
	}{
		{"cattle.io", true},
		{"management.cattle.io", true},
		{"provisioning.cattle.io", true},
		{"cluster.x-k8s.io", true},
		{"infrastructure.cluster.x-k8s.io", true},
		{"helm.cattle.io", false},
		{"k3s.cattle.io", false},
		{"addons.k3s.cattle.io", false},
		{"cert-manager.io", false},
		{"notcattle.io", false},
		{"apps", false},
		{"", false},
	}
	for _, tt := range tests {
		assert.Equal(t, rancherGroup(tt.group), tt.want, tt.group)
	}
}

func TestIsRancherNamespace(t *testing.T) {
	tests := []struct {
		namespace string
		want      bool
	}{
		{"cattle-system", true},
		{"cattle-fleet-system", true},
		{"fleet-default", true},
		{"cluster-fleet-default-lima-demo-1a2b3c", true},
		{"local", true},
		{"cis-operator-system", true},
		{"rancher-operator-system", true},
		{"kube-system", false},
		{"default", false},
		{"cert-manager", false},
		{"localstack", false},
		{"my-cattle-app", false},
	}
	for _, tt := range tests {
		assert.Equal(t, isRancherNamespace(tt.namespace), tt.want, tt.namespace)
	}
}

func TestRancherWebhook(t *testing.T) {
	tests := []struct {
		name       string
		namespaces []string
		want       bool
	}{
		{"rancher.cattle.io", []string{"cattle-system"}, true},
		{"validating-webhook-configuration", []string{"cattle-provisioning-capi-system"}, true},
		{"validating-webhook-configuration", []string{"other", "cattle-capi-system"}, true},
		{"cert-manager-webhook", []string{"cert-manager"}, false},
		{"external", []string{""}, false},
	}
	for _, tt := range tests {
		assert.Equal(t, rancherWebhook(tt.name, tt.namespaces), tt.want, "%s %v", tt.name, tt.namespaces)
	}
}

// newObject returns an unstructured object of kind with labels, named
// namespace/name, or name when namespace is "".
func newObject(kind, namespace, name string, labels map[string]string) unstructured.Unstructured {
	var obj unstructured.Unstructured
	obj.SetGroupVersionKind(schema.GroupVersionKind{Group: "example.com", Version: "v1", Kind: kind})
	obj.SetNamespace(namespace)
	obj.SetName(name)
	obj.SetLabels(labels)
	return obj
}

func TestCertManagerKeptFor(t *testing.T) {
	tests := []struct {
		name  string
		users []unstructured.Unstructured
		want  []string
	}{
		{"no users", nil, nil},
		{"users", []unstructured.Unstructured{
			newObject("Issuer", "web", "ca", nil),
			newObject("Certificate", "web", "site", nil),
			newObject("ClusterIssuer", "", "letsencrypt", nil),
			newObject("Certificate", "api", "tls", nil),
		}, []string{"Certificate api/tls", "Certificate web/site", "ClusterIssuer letsencrypt", "Issuer web/ca"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.DeepEqual(t, certManagerKeptFor(tt.users), tt.want)
		})
	}
}

func TestManagedClusters(t *testing.T) {
	machine := func(name, cluster string) unstructured.Unstructured {
		return newObject("LimaMachine", "fleet-default", name, map[string]string{clusterNameLabel: cluster})
	}
	vm := func(name, machineNamespace, machineName string) limav1alpha1.LimaVM {
		return limav1alpha1.LimaVM{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: map[string]string{
			capiv1alpha1.NodeVMMachineNamespaceLabel: machineNamespace, capiv1alpha1.NodeVMMachineNameLabel: machineName,
		}}}
	}
	clusters := []unstructured.Unstructured{
		newObject("Cluster", "fleet-default", "zeta", nil),
		newObject("Cluster", "fleet-default", "alpha", nil),
		newObject("Cluster", "fleet-default", "empty", nil),
	}
	machines := []unstructured.Unstructured{
		machine("alpha-2", "alpha"),
		machine("alpha-1", "alpha"),
		machine("zeta-1", "zeta"),
	}
	vms := []limav1alpha1.LimaVM{
		vm("alpha-2", "fleet-default", "alpha-2"),
		vm("zeta-1", "fleet-default", "zeta-1"),
		vm("alpha-1", "fleet-default", "alpha-1"),
		// A node VM whose LimaMachine is in another namespace doesn't
		// belong to these clusters.
		vm("other", "elsewhere", "alpha-1"),
		// A node VM whose LimaMachine is gone isn't listed.
		vm("orphan", "fleet-default", "gone"),
	}
	assert.DeepEqual(t, managedClusters(clusters, machines, vms), []appv1alpha1.ManagedCluster{
		{Name: "alpha", NodeVMs: []string{"alpha-1", "alpha-2"}},
		{Name: "empty"},
		{Name: "zeta", NodeVMs: []string{"zeta-1"}},
	})
	assert.Assert(t, managedClusters(nil, machines, vms) == nil)
}

func TestRunUninstallStepsWithoutGuest(t *testing.T) {
	tests := []struct {
		step string
		want string
	}{
		{appv1alpha1.RancherManagerStepCleanUp, appv1alpha1.RancherManagerStepCleanUp},
		{appv1alpha1.RancherManagerStepRemoveCertManager, appv1alpha1.RancherManagerStepRemoveCertManager},
		{appv1alpha1.RancherManagerStepRancher, appv1alpha1.RancherManagerStepDeleteClusters},
		{"", appv1alpha1.RancherManagerStepDeleteClusters},
	}
	for _, tt := range tests {
		r := &Reconciler{K3sConfigPath: filepath.Join(t.TempDir(), "k3s.yaml")}
		status := &appv1alpha1.RancherManagerStatus{Step: tt.step}
		step, err := r.runUninstallSteps(context.Background(), status)
		assert.ErrorContains(t, err, "read guest kubeconfig")
		assert.Equal(t, step, tt.want, tt.step)
	}
}
