// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limavm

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

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
)

// stubSessions reports a session for each key that maps to true.
type stubSessions map[string]bool

func (s stubSessions) Has(key string) bool { return s[key] }

func TestShellSessionReconcile(t *testing.T) {
	tests := []struct {
		name    string
		stored  bool
		session bool
		want    bool
		patches int
	}{
		{"clears a stale value", true, false, false, 1},
		{"marks an open session", false, true, true, 1},
		{"leaves an equal value", true, true, true, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			assert.NilError(t, v1alpha1.AddToScheme(scheme))
			obj := &v1alpha1.LimaVM{
				ObjectMeta: metav1.ObjectMeta{Namespace: "rancher-desktop", Name: "abc"},
				Status:     v1alpha1.LimaVMStatus{ShellSessionOpen: tt.stored},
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
			r := &shellSessionReconciler{Client: c, sessions: stubSessions{"rancher-desktop/abc": tt.session}}
			key := types.NamespacedName{Namespace: "rancher-desktop", Name: "abc"}

			_, err := r.Reconcile(t.Context(), reconcile.Request{NamespacedName: key})
			assert.NilError(t, err)

			var got v1alpha1.LimaVM
			assert.NilError(t, c.Get(t.Context(), key, &got))
			assert.Equal(t, tt.want, got.Status.ShellSessionOpen)
			assert.Equal(t, tt.patches, patches)
		})
	}
}

func TestShellSessionReconcileMissingObject(t *testing.T) {
	scheme := runtime.NewScheme()
	assert.NilError(t, v1alpha1.AddToScheme(scheme))
	c := fake.NewClientBuilder().WithScheme(scheme).Build()
	r := &shellSessionReconciler{Client: c, sessions: stubSessions{"rancher-desktop/abc": true}}
	key := types.NamespacedName{Namespace: "rancher-desktop", Name: "abc"}
	_, err := r.Reconcile(t.Context(), reconcile.Request{NamespacedName: key})
	assert.NilError(t, err)
}
