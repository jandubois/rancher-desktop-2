// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors
package base

import (
	"testing"

	"gotest.tools/v3/assert"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/kubectl/pkg/scheme"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/testapiserver"
)

func TestEnsureNamespace(t *testing.T) {
	cfg := testapiserver.Start(t).Config
	c, err := client.New(cfg, client.Options{})
	assert.NilError(t, err, "failed to create client")

	owner := &corev1.Namespace{Name: "owner"}
	assert.NilError(t, c.Create(t.Context(), owner), "failed to create owner")

	t.Run("creates a missing namespace with the owner as controller", func(t *testing.T) {
		assert.NilError(t, EnsureNamespace(t.Context(), c, c, "missing", owner, scheme.Scheme))
		ns := &corev1.Namespace{}
		assert.NilError(t, c.Get(t.Context(), client.ObjectKey{Name: "missing"}, ns))
		assert.Check(t, metav1.IsControlledBy(ns, owner), "owner references: %v", ns.OwnerReferences)
	})

	t.Run("leaves an existing namespace's owner references alone", func(t *testing.T) {
		assert.NilError(t, c.Create(t.Context(), &corev1.Namespace{Name: "existing"}))
		assert.NilError(t, EnsureNamespace(t.Context(), c, c, "existing", owner, scheme.Scheme))
		ns := &corev1.Namespace{}
		assert.NilError(t, c.Get(t.Context(), client.ObjectKey{Name: "existing"}, ns))
		assert.Check(t, len(ns.OwnerReferences) == 0, "owner references: %v", ns.OwnerReferences)
	})
}
