// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package ranchermanager

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gotest.tools/v3/assert"

	apiextensionsclientset "k8s.io/apiextensions-apiserver/pkg/client/clientset/clientset"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/crds"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/testapiserver"
)

func TestReconcile(t *testing.T) {
	env := testapiserver.Start(t)
	ctx := t.Context()
	clientset, err := apiextensionsclientset.NewForConfig(env.Config)
	assert.NilError(t, err)
	crdClient := clientset.ApiextensionsV1().CustomResourceDefinitions()
	appCRD, err := os.ReadFile(filepath.Join("..", "app", "crd.yaml"))
	assert.NilError(t, err)
	for _, data := range []string{string(appCRD), rancherManagerCRD} {
		decoded, err := crds.Decode(data)
		assert.NilError(t, err)
		for _, crd := range decoded {
			_, err := crds.Apply(ctx, crdClient, &crd)
			assert.NilError(t, err)
			assert.NilError(t, crds.WaitEstablished(ctx, crdClient, crd.Name, time.Minute))
		}
	}

	scheme := k8sruntime.NewScheme()
	assert.NilError(t, appv1alpha1.AddToScheme(scheme))
	c, err := client.New(env.Config, client.Options{Scheme: scheme})
	assert.NilError(t, err)
	assert.NilError(t, c.Create(ctx, &appv1alpha1.App{
		ObjectMeta: metav1.ObjectMeta{Name: appName},
		Spec: appv1alpha1.AppSpec{
			ContainerEngine: appv1alpha1.ContainerEngineSpec{Name: "moby"},
			Kubernetes:      appv1alpha1.KubernetesSpec{Enabled: true, Version: "v1.36.6"},
		},
	}))

	fetches := map[string]int{}
	fail := map[string]bool{}
	fetch := func(_ context.Context, url string) ([]byte, error) {
		fetches[url]++
		if fail[url] {
			return nil, errors.New("unreachable")
		}
		return []byte(testIndex), nil
	}
	communityURL, primeURL := editionIndexes[0].url, editionIndexes[1].url
	key := client.ObjectKey{Name: appv1alpha1.RancherManagerName}
	req := ctrl.Request{}

	// Without createSingleton, the reconciler leaves the singleton missing.
	r := &Reconciler{Client: c, fetchIndex: fetch}
	_, err = r.Reconcile(ctx, req)
	assert.NilError(t, err)
	assert.Assert(t, apierrors.IsNotFound(c.Get(ctx, key, &appv1alpha1.RancherManager{})))

	// With every download failing, the message reports it.
	r.createSingleton = true
	fail[communityURL], fail[primeURL] = true, true
	result, err := r.Reconcile(ctx, req)
	assert.NilError(t, err)
	assert.Equal(t, result.RequeueAfter, requeueIdle)
	var manager appv1alpha1.RancherManager
	assert.NilError(t, c.Get(ctx, key, &manager))
	assert.Equal(t, manager.Spec.Installed, false)
	assert.Equal(t, manager.Status.Phase, appv1alpha1.RancherManagerPhaseNotInstalled)
	assert.Equal(t, manager.Status.KubernetesVersion, "1.36.6")
	assert.Assert(t, len(manager.Status.Versions) == 0)
	assert.Assert(t, strings.Contains(manager.Status.Message, "unreachable"), manager.Status.Message)

	// The releases of one edition clear the message while the other edition
	// still fails. A new reconciler, like rdd after a restart, still
	// recognizes the message.
	fail[communityURL] = false
	r = &Reconciler{Client: c, fetchIndex: fetch, createSingleton: true}
	_, err = r.Reconcile(ctx, req)
	assert.NilError(t, err)
	assert.NilError(t, c.Get(ctx, key, &manager))
	assert.Equal(t, manager.Status.Message, "")
	assert.Equal(t, len(manager.Status.Versions), 5)
	assert.DeepEqual(t, manager.Status.Versions[0], appv1alpha1.RancherManagerVersion{
		Edition: "community", Version: "2.15.3", KubeVersion: "< 1.37.0-0", Compatible: true,
	})

	// A downloaded index stays in use; the failed one is downloaded again.
	fail[primeURL] = false
	_, err = r.Reconcile(ctx, req)
	assert.NilError(t, err)
	assert.Equal(t, fetches[communityURL], 2)
	assert.Equal(t, fetches[primeURL], 3)
	assert.NilError(t, c.Get(ctx, key, &manager))
	assert.Equal(t, len(manager.Status.Versions), 10)
	assert.Equal(t, manager.Status.Versions[5].Edition, appv1alpha1.RancherManagerEditionPrime)
}
