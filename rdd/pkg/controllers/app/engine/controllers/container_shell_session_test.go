// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"
	"testing"

	"gotest.tools/v3/assert"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
)

// stubSessions reports a session for each key that maps to true.
type stubSessions map[string]bool

func (s stubSessions) Has(key string) bool { return s[key] }

func TestContainerShellSessionReconcile(t *testing.T) {
	tests := []struct {
		name      string
		namespace string
		stored    bool
		session   bool
		want      bool
		patches   int
	}{
		{"clears a stale value", appv1alpha1.AppNamespace, true, false, false, 1},
		{"marks an open session", appv1alpha1.AppNamespace, false, true, true, 1},
		{"leaves an equal value", appv1alpha1.AppNamespace, true, true, true, 0},
		{"ignores another namespace", "other", false, true, false, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			assert.NilError(t, containersv1alpha1.AddToScheme(scheme))
			obj := &containersv1alpha1.Container{
				ObjectMeta: metav1.ObjectMeta{Namespace: tt.namespace, Name: "abc"},
				Status:     containersv1alpha1.ContainerStatus{ShellSessionOpen: tt.stored},
			}
			patches := 0
			c := fake.NewClientBuilder().
				WithScheme(scheme).
				WithObjects(obj).
				WithStatusSubresource(obj).
				WithInterceptorFuncs(interceptor.Funcs{
					SubResourcePatch: func(ctx context.Context, c client.Client, subResource string, obj client.Object, patch client.Patch, opts ...client.SubResourcePatchOption) error {
						patches++
						return c.SubResource(subResource).Patch(ctx, obj, patch, opts...)
					},
				}).
				Build()
			r := &containerShellSessionReconciler{Client: c, sessions: stubSessions{"abc": tt.session}}
			key := types.NamespacedName{Namespace: tt.namespace, Name: "abc"}

			_, err := r.Reconcile(t.Context(), reconcile.Request{NamespacedName: key})
			assert.NilError(t, err)

			var got containersv1alpha1.Container
			assert.NilError(t, c.Get(t.Context(), key, &got))
			assert.Equal(t, tt.want, got.Status.ShellSessionOpen)
			assert.Equal(t, tt.patches, patches)
		})
	}
}

func TestContainerShellSessionReconcileMissingObject(t *testing.T) {
	scheme := runtime.NewScheme()
	assert.NilError(t, containersv1alpha1.AddToScheme(scheme))
	c := fake.NewClientBuilder().WithScheme(scheme).Build()
	r := &containerShellSessionReconciler{Client: c, sessions: stubSessions{"abc": true}}
	key := types.NamespacedName{Namespace: appv1alpha1.AppNamespace, Name: "abc"}
	_, err := r.Reconcile(t.Context(), reconcile.Request{NamespacedName: key})
	assert.NilError(t, err)
}
