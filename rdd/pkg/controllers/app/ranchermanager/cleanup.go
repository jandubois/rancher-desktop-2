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

	admissionregistrationv1 "k8s.io/api/admissionregistration/v1"
	coordinationv1 "k8s.io/api/coordination/v1"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	apiextensionsv1client "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset/typed/apiextensions/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/discovery"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"
)

// apiServiceGVK is the aggregation layer's APIService kind, which rdd reads
// and deletes as unstructured objects.
var apiServiceGVK = schema.GroupVersionKind{Group: "apiregistration.k8s.io", Version: "v1", Kind: "APIService"}

// rancherLease is the Lease through which Rancher's controllers elect a
// leader. It is in kube-system, outside Rancher's namespaces, so the cleanup
// deletes it by name.
var rancherLease = client.ObjectKey{Namespace: metav1.NamespaceSystem, Name: "cattle-controllers"}

// rancherNamespaces are namespaces that Rancher and its Fleet, provisioning
// and tool charts create under names that don't start with one of
// rancherNamespacePrefixes.
var rancherNamespaces = []string{
	"local",
	"cis-operator-system",
	"rancher-operator-system",
}

// rancherNamespacePrefixes start the names of the namespaces that Rancher
// and Fleet create, apart from rancherNamespaces. Rancher also creates
// namespaces whose names start with p-, c-, u- or user-, but the cleanup
// leaves those alone, because a user's own namespace can have such a name.
var rancherNamespacePrefixes = []string{"cattle-", "fleet-", "cluster-fleet-"}

// k3sGroups are the cattle.io API groups of k3s itself. Their CRDs and
// objects stay, so that k3s's HelmCharts and add-ons keep working.
var k3sGroups = []string{"helm.cattle.io", "k3s.cattle.io"}

// certManagerGroup is cert-manager's API group; its subgroups, such as
// acme.cert-manager.io, belong to cert-manager too.
const certManagerGroup = "cert-manager.io"

// inGroup reports whether group is base or one of its subgroups.
func inGroup(group, base string) bool {
	return group == base || strings.HasSuffix(group, "."+base)
}

// rancherGroup reports whether the cleanup deletes the CRDs and API services
// of group. It does for Rancher's group cattle.io and Cluster API's group
// cluster.x-k8s.io, and for their subgroups, except k3sGroups.
func rancherGroup(group string) bool {
	if slices.ContainsFunc(k3sGroups, func(k3s string) bool { return inGroup(group, k3s) }) {
		return false
	}
	return inGroup(group, "cattle.io") || inGroup(group, "cluster.x-k8s.io")
}

// isRancherNamespace reports whether namespace is one that Rancher or Fleet
// creates.
func isRancherNamespace(namespace string) bool {
	return slices.Contains(rancherNamespaces, namespace) ||
		slices.ContainsFunc(rancherNamespacePrefixes, func(prefix string) bool { return strings.HasPrefix(namespace, prefix) })
}

// rancherWebhook reports whether the cleanup deletes the webhook
// configuration name, whose webhooks call services in serviceNamespaces.
// Rancher's own configurations have cattle.io in their names. A
// configuration whose service is in a Rancher namespace goes too, because
// its webhook stops answering once the cleanup deletes that namespace.
func rancherWebhook(name string, serviceNamespaces []string) bool {
	return strings.Contains(name, "cattle.io") || slices.ContainsFunc(serviceNamespaces, isRancherNamespace)
}

// cleanUpRancher deletes what Rancher leaves behind once its chart is
// uninstalled. Those are Rancher's webhook configurations, its Lease in
// kube-system, the API services and CRDs of Rancher's and Cluster API's
// groups with the CRDs' objects, Rancher's namespaces, and the
// ClusterRoleBindings that bind only ServiceAccounts in those namespaces.
// It returns errWaiting until all of them are gone. Each pass also clears
// the finalizers that clearRancherFinalizers selects, because Rancher's
// controllers, which would remove them, are gone.
func cleanUpRancher(ctx context.Context, c client.Client, crds apiextensionsv1client.CustomResourceDefinitionInterface, disco discovery.DiscoveryInterface) error {
	// The webhooks go first, so that a webhook whose service is gone doesn't
	// reject the deletions that follow.
	cleanups := []func() (int, error){
		func() (int, error) { return deleteRancherWebhooks(ctx, c) },
		func() (int, error) { return deleteRancherAPIServices(ctx, c) },
		func() (int, error) { return deleteCRDsWhere(ctx, crds, c, rancherGroup) },
		func() (int, error) { return deleteRancherNamespaces(ctx, c) },
		func() (int, error) { return deleteRancherBindings(ctx, c) },
		// A Rancher pod that is still running recreates the Lease when it
		// renews it. A namespace is deleted only after its pods are gone, so
		// the Lease check comes after the namespace check. Then a pass that
		// finds neither left found the Lease gone after the last Rancher pod
		// had stopped, so the Lease stays gone.
		func() (int, error) { return deleteRancherLease(ctx, c) },
		func() (int, error) { return 0, clearRancherFinalizers(ctx, c, disco) },
	}
	left := 0
	var errs []error
	for _, cleanup := range cleanups {
		n, err := cleanup()
		left += n
		errs = append(errs, err)
	}
	if err := errors.Join(errs...); err != nil {
		return err
	}
	if left > 0 {
		return errWaiting
	}
	return nil
}

// deleteRancherWebhooks deletes the validating and mutating webhook
// configurations that rancherWebhook selects, and returns how many are left.
func deleteRancherWebhooks(ctx context.Context, c client.Client) (int, error) {
	var validating admissionregistrationv1.ValidatingWebhookConfigurationList
	if err := c.List(ctx, &validating); err != nil {
		return 0, fmt.Errorf("list validating webhook configurations: %w", err)
	}
	var mutating admissionregistrationv1.MutatingWebhookConfigurationList
	if err := c.List(ctx, &mutating); err != nil {
		return 0, fmt.Errorf("list mutating webhook configurations: %w", err)
	}
	var selected []client.Object
	for i := range validating.Items {
		config := &validating.Items[i]
		var namespaces []string
		for _, webhook := range config.Webhooks {
			namespaces = append(namespaces, serviceNamespace(webhook.ClientConfig))
		}
		if rancherWebhook(config.Name, namespaces) {
			selected = append(selected, config)
		}
	}
	for i := range mutating.Items {
		config := &mutating.Items[i]
		var namespaces []string
		for _, webhook := range config.Webhooks {
			namespaces = append(namespaces, serviceNamespace(webhook.ClientConfig))
		}
		if rancherWebhook(config.Name, namespaces) {
			selected = append(selected, config)
		}
	}
	return len(selected), deleteAll(ctx, c, selected)
}

// serviceNamespace returns the namespace of the service that a webhook
// calls, or "" when it calls a URL.
func serviceNamespace(config admissionregistrationv1.WebhookClientConfig) string {
	if config.Service == nil {
		return ""
	}
	return config.Service.Namespace
}

// deleteRancherAPIServices deletes the APIServices of the groups that
// rancherGroup selects, and returns how many are left.
func deleteRancherAPIServices(ctx context.Context, c client.Client) (int, error) {
	services, err := listObjects(ctx, c, apiServiceGVK)
	if err != nil {
		return 0, err
	}
	var selected []client.Object
	for i := range services {
		group, _, _ := unstructured.NestedString(services[i].Object, "spec", "group")
		if rancherGroup(group) {
			selected = append(selected, &services[i])
		}
	}
	return len(selected), deleteAll(ctx, c, selected)
}

// deleteRancherLease deletes rancherLease, and returns 1 while it is left.
func deleteRancherLease(ctx context.Context, c client.Client) (int, error) {
	var lease coordinationv1.Lease
	if err := c.Get(ctx, rancherLease, &lease); err != nil {
		return 0, client.IgnoreNotFound(err)
	}
	return 1, deleteUnlessDeleting(ctx, c, &lease)
}

// deleteRancherNamespaces clears the metadata finalizers of Rancher's
// namespaces, deletes those namespaces, and returns how many are left.
// Kubernetes' own finalizer is in spec.finalizers and stays, so the
// namespace controller still deletes their contents.
func deleteRancherNamespaces(ctx context.Context, c client.Client) (int, error) {
	var namespaces corev1.NamespaceList
	if err := c.List(ctx, &namespaces); err != nil {
		return 0, fmt.Errorf("list namespaces: %w", err)
	}
	var selected []client.Object
	for i := range namespaces.Items {
		if isRancherNamespace(namespaces.Items[i].Name) {
			selected = append(selected, &namespaces.Items[i])
		}
	}
	return len(selected), deleteAll(ctx, c, selected)
}

// deleteRancherBindings deletes each ClusterRoleBinding whose subjects are
// all ServiceAccounts in Rancher's namespaces, and returns how many are
// left. k3s's helm-controller binds cluster-admin to the ServiceAccount of
// each HelmChart's install Job, and doesn't set an owner on the binding. So
// deleting the namespace of a HelmChart, such as the one that installs
// rdd's UI extension, leaves its binding behind.
func deleteRancherBindings(ctx context.Context, c client.Client) (int, error) {
	var bindings rbacv1.ClusterRoleBindingList
	if err := c.List(ctx, &bindings); err != nil {
		return 0, fmt.Errorf("list cluster role bindings: %w", err)
	}
	outsideRancher := func(subject rbacv1.Subject) bool {
		return subject.Kind != rbacv1.ServiceAccountKind || !isRancherNamespace(subject.Namespace)
	}
	var selected []client.Object
	for i := range bindings.Items {
		subjects := bindings.Items[i].Subjects
		if len(subjects) > 0 && !slices.ContainsFunc(subjects, outsideRancher) {
			selected = append(selected, &bindings.Items[i])
		}
	}
	return len(selected), deleteAll(ctx, c, selected)
}

// clearRancherFinalizers clears the finalizers of every object in the
// namespaces that isRancherNamespace selects, so that the namespace
// controller can delete those objects and then the namespaces. It also
// clears the finalizers of every cluster-scoped object that has an owner in
// a group that rancherGroup selects. GC deletes such an object only once
// its owners are gone, and that can happen after the uninstall has
// finished. So clearRancherFinalizers doesn't wait for the deletion to
// start. It returns an error when discovery fails as a whole, and otherwise
// the errors from clearing finalizers.
func clearRancherFinalizers(ctx context.Context, c client.Client, disco discovery.DiscoveryInterface) error {
	lists, err := disco.ServerPreferredResources()
	// A group whose discovery fails, such as one whose API service is down,
	// is missing from lists, and the other groups still get cleared.
	if err != nil && !discovery.IsGroupDiscoveryFailedError(err) {
		return fmt.Errorf("discover the API resources: %w", err)
	}
	var errs []error
	for _, list := range lists {
		gv, err := schema.ParseGroupVersion(list.GroupVersion)
		if err != nil {
			logf.FromContext(ctx).V(1).Info("Cannot parse the group version", "groupVersion", list.GroupVersion, "err", err)
			continue
		}
		for _, resource := range list.APIResources {
			if resource.Name == "events" || !slices.Contains(resource.Verbs, "list") || !slices.Contains(resource.Verbs, "patch") {
				continue
			}
			gvk := gv.WithKind(resource.Kind)
			objects := &metav1.PartialObjectMetadataList{}
			objects.SetGroupVersionKind(gv.WithKind(resource.Kind + "List"))
			if err := c.List(ctx, objects); err != nil {
				// Skip a kind that can't be listed, such as one whose
				// conversion webhook is down, and clear the other kinds.
				if !apimeta.IsNoMatchError(err) && !apierrors.IsNotFound(err) {
					logf.FromContext(ctx).V(1).Info("Cannot list objects to clear their finalizers", "kind", gvk, "err", err)
				}
				continue
			}
			for i := range objects.Items {
				obj := &objects.Items[i]
				// Select by namespace and owner, never by finalizer name.
				// Many of Rancher's finalizers start with wrangler.cattle.io/,
				// but so do those of k3s's own controllers, such as
				// wrangler.cattle.io/on-helm-chart-remove on its HelmCharts
				// and wrangler.cattle.io/node on its node, and those must
				// stay.
				if resource.Namespaced && !isRancherNamespace(obj.Namespace) || !resource.Namespaced && !ownedByRancher(obj) {
					continue
				}
				obj.SetGroupVersionKind(gvk)
				if err := clearFinalizers(ctx, c, obj); err != nil {
					errs = append(errs, err)
				}
			}
		}
	}
	return errors.Join(errs...)
}

// ownedByRancher reports whether obj has an owner in a group that
// rancherGroup selects.
func ownedByRancher(obj client.Object) bool {
	return slices.ContainsFunc(obj.GetOwnerReferences(), func(owner metav1.OwnerReference) bool {
		gv, err := schema.ParseGroupVersion(owner.APIVersion)
		return err == nil && rancherGroup(gv.Group)
	})
}

// deleteCRDs deletes the CRDs of group and its subgroups, with their
// objects, and returns errWaiting until they are gone.
func deleteCRDs(ctx context.Context, crds apiextensionsv1client.CustomResourceDefinitionInterface, c client.Client, group string) error {
	left, err := deleteCRDsWhere(ctx, crds, c, func(g string) bool { return inGroup(g, group) })
	if err != nil {
		return err
	}
	if left > 0 {
		return errWaiting
	}
	return nil
}

// deleteCRDsWhere deletes each CRD whose group passes selected, after
// clearing the finalizers of its objects, so that the objects go without
// the controllers that added the finalizers. It returns how many of those
// CRDs are left.
func deleteCRDsWhere(ctx context.Context, crds apiextensionsv1client.CustomResourceDefinitionInterface, c client.Client, selected func(group string) bool) (int, error) {
	list, err := crds.List(ctx, metav1.ListOptions{})
	if err != nil {
		return 0, fmt.Errorf("list CRDs: %w", err)
	}
	left := 0
	var errs []error
	for i := range list.Items {
		crd := &list.Items[i]
		if !selected(crd.Spec.Group) {
			continue
		}
		left++
		if err := clearObjectFinalizers(ctx, c, crd); err != nil {
			errs = append(errs, err)
			continue
		}
		if crd.DeletionTimestamp != nil {
			continue
		}
		if err := crds.Delete(ctx, crd.Name, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
			errs = append(errs, fmt.Errorf("delete CRD %s: %w", crd.Name, err))
		}
	}
	return left, errors.Join(errs...)
}

// clearObjectFinalizers clears the finalizers of every object of crd.
func clearObjectFinalizers(ctx context.Context, c client.Client, crd *apiextensionsv1.CustomResourceDefinition) error {
	for _, version := range crd.Spec.Versions {
		if !version.Storage {
			continue
		}
		objects, err := listObjects(ctx, c, schema.GroupVersionKind{Group: crd.Spec.Group, Version: version.Name, Kind: crd.Spec.Names.Kind})
		if err != nil {
			return err
		}
		for i := range objects {
			if err := clearFinalizers(ctx, c, &objects[i]); err != nil {
				return err
			}
		}
	}
	return nil
}

// clearFinalizers clears obj's finalizers when it has any.
func clearFinalizers(ctx context.Context, c client.Client, obj client.Object) error {
	if len(obj.GetFinalizers()) == 0 {
		return nil
	}
	if err := c.Patch(ctx, obj, removeFinalizersPatch); err != nil && !apierrors.IsNotFound(err) {
		return fmt.Errorf("clear the finalizers of %s: %w", client.ObjectKeyFromObject(obj), err)
	}
	return nil
}

// deleteAll clears the finalizers of each of objects and deletes it.
func deleteAll(ctx context.Context, c client.Client, objects []client.Object) error {
	var errs []error
	for _, obj := range objects {
		if err := clearFinalizers(ctx, c, obj); err != nil {
			errs = append(errs, err)
			continue
		}
		if err := deleteUnlessDeleting(ctx, c, obj); err != nil {
			errs = append(errs, fmt.Errorf("delete %s: %w", obj.GetName(), err))
		}
	}
	return errors.Join(errs...)
}
