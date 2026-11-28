// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"fmt"
	"strings"

	"k8s.io/apimachinery/pkg/api/equality"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/yaml"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

const (
	// managedByLabel marks the HelmCharts that rdd creates for Rancher
	// Manager.
	managedByLabel = "rancherdesktop.io/managed-by"
	// managedByValue is managedByLabel's value.
	managedByValue = "rancher-manager"

	certManagerChartName = "cert-manager"
	certManagerVersion   = "v1.21.3"
	certManagerRepo      = "https://charts.jetstack.io"
	certManagerNamespace = "cert-manager"
	// certManagerCRDName is cert-manager's Certificate CRD. Its presence
	// tells us that cert-manager is installed.
	certManagerCRDName = "certificates.cert-manager.io"

	rancherChartName = "rancher"
	rancherNamespace = "cattle-system"
)

// helmChartGVK is k3s's HelmChart kind. rdd has no Go types for it, so it
// reads and writes HelmCharts as unstructured objects.
var helmChartGVK = schema.GroupVersionKind{Group: "helm.cattle.io", Version: "v1", Kind: "HelmChart"}

// newHelmChart returns a HelmChart named name in kube-system, labelled as
// rdd's, that installs chart from repo into targetNamespace with values.
func newHelmChart(name, repo, chart, version, targetNamespace string, values map[string]any) (*unstructured.Unstructured, error) {
	valuesContent, err := yaml.Marshal(values)
	if err != nil {
		return nil, fmt.Errorf("marshal %s values: %w", name, err)
	}
	obj := &unstructured.Unstructured{Object: map[string]any{
		"spec": map[string]any{
			"repo":            repo,
			"chart":           chart,
			"version":         version,
			"targetNamespace": targetNamespace,
			"createNamespace": true,
			"valuesContent":   string(valuesContent),
		},
	}}
	obj.SetGroupVersionKind(helmChartGVK)
	obj.SetNamespace(metav1.NamespaceSystem)
	obj.SetName(name)
	obj.SetLabels(map[string]string{managedByLabel: managedByValue})
	return obj, nil
}

// certManagerChart returns the HelmChart that installs cert-manager with its
// CRDs. cert-manager's chart puts its leader-election Leases in kube-system by
// default. This HelmChart puts them in certManagerNamespace instead, so that
// the uninstall removes them when it deletes that namespace. A Lease left
// behind makes the next install's pods wait a full lease duration before they
// can lead, because a pod times a Lease from when it first sees it, not from
// the Lease's last renewal.
func certManagerChart() (*unstructured.Unstructured, error) {
	return newHelmChart(certManagerChartName, certManagerRepo, "cert-manager", certManagerVersion, certManagerNamespace,
		map[string]any{
			"crds":   map[string]any{"enabled": true},
			"global": map[string]any{"leaderElection": map[string]any{"namespace": certManagerNamespace}},
		})
}

// rancherChart returns the HelmChart that installs version of edition's
// rancher chart, serving Rancher at hostname.
func rancherChart(edition appv1alpha1.RancherManagerEdition, version, hostname string) (*unstructured.Unstructured, error) {
	repo, ok := chartRepo(edition)
	if !ok {
		return nil, fmt.Errorf("unknown edition %q", edition)
	}
	return newHelmChart(rancherChartName, repo, "rancher", version, rancherNamespace,
		map[string]any{"hostname": hostname, "replicas": 1})
}

// applyHelmChart creates desired, or updates each spec field of the existing
// HelmChart that differs from desired's. Fields that desired doesn't set keep
// their values. It returns the existing HelmChart's failure, as
// helmChartFailure reports it. A HelmChart without our label belongs to
// someone else, so applyHelmChart leaves it alone and returns an error.
func applyHelmChart(ctx context.Context, c client.Client, desired *unstructured.Unstructured) (string, error) {
	existing := &unstructured.Unstructured{}
	existing.SetGroupVersionKind(helmChartGVK)
	err := c.Get(ctx, client.ObjectKeyFromObject(desired), existing)
	if apierrors.IsNotFound(err) {
		return "", c.Create(ctx, desired)
	}
	if err != nil {
		return "", err
	}
	if !managedByRDD(existing) {
		return "", fmt.Errorf("HelmChart %s/%s exists and rdd didn't create it", existing.GetNamespace(), existing.GetName())
	}
	changed := false
	spec, _, _ := unstructured.NestedMap(existing.Object, "spec")
	if spec == nil {
		spec = map[string]any{}
	}
	for key, value := range desired.Object["spec"].(map[string]any) {
		if !equality.Semantic.DeepEqual(spec[key], value) {
			spec[key] = value
			changed = true
		}
	}
	if changed {
		existing.Object["spec"] = spec
		if err := c.Update(ctx, existing); err != nil {
			return "", err
		}
	}
	return helmChartFailure(existing), nil
}

// helmChartFailure returns chart's name and the message of its Failed
// condition while that condition is True, or "" otherwise. helm-controller
// sets that condition when the chart's install job fails.
func helmChartFailure(chart *unstructured.Unstructured) string {
	conditions, _, _ := unstructured.NestedSlice(chart.Object, "status", "conditions")
	for _, item := range conditions {
		condition, ok := item.(map[string]any)
		if !ok || condition["type"] != "Failed" || condition["status"] != "True" {
			continue
		}
		message, _ := condition["message"].(string)
		if message == "" {
			message, _ = condition["reason"].(string)
		}
		return chart.GetName() + ": " + strings.TrimSpace(message)
	}
	return ""
}

// managedByRDD reports whether obj has our label.
func managedByRDD(obj *unstructured.Unstructured) bool {
	return obj.GetLabels()[managedByLabel] == managedByValue
}

// certManagerSource decides who installs cert-manager. A cert-manager
// HelmChart in kube-system with our label means that rdd installs it, and
// one without our label means that someone else did. Without that HelmChart,
// cert-manager's Certificate CRD means that someone else installed it. With
// neither, rdd installs it. chart is nil when the HelmChart is missing.
func certManagerSource(chart *unstructured.Unstructured, crdExists bool) appv1alpha1.CertManagerSource {
	switch {
	case chart != nil && managedByRDD(chart):
		return appv1alpha1.CertManagerSourceRDD
	case chart != nil, crdExists:
		return appv1alpha1.CertManagerSourcePreexisting
	default:
		return appv1alpha1.CertManagerSourceRDD
	}
}

// rancherOwner says who installed Rancher in the guest cluster.
type rancherOwner int

const (
	rancherAbsent rancherOwner = iota
	rancherOurs
	rancherForeign
)

// rancherOwnerOf decides who installed Rancher. A rancher HelmChart in
// kube-system is ours when it has our label, and someone else's when it
// doesn't. Without that HelmChart, Rancher's Deployment means someone
// installed Rancher another way, for example with helm install. chart is nil
// when the HelmChart is missing.
func rancherOwnerOf(chart *unstructured.Unstructured, deploymentExists bool) rancherOwner {
	switch {
	case chart != nil && managedByRDD(chart):
		return rancherOurs
	case chart != nil, deploymentExists:
		return rancherForeign
	default:
		return rancherAbsent
	}
}
