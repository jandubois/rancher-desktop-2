// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package guestclient

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"gotest.tools/v3/assert"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/envtest"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/testapiserver"
)

func TestConnect(t *testing.T) {
	env := testapiserver.Start(t)
	user, err := env.AddUser(envtest.User{Name: "guestclient-test", Groups: []string{"system:masters"}}, nil)
	assert.NilError(t, err)
	kubeConfig, err := user.KubeConfig()
	assert.NilError(t, err)

	path := filepath.Join(t.TempDir(), "k3s.yaml")
	scheme := runtime.NewScheme()
	assert.NilError(t, corev1.AddToScheme(scheme))
	g := New(path, scheme, 10*time.Second)

	_, err = g.Connect()
	assert.ErrorContains(t, err, "read guest kubeconfig")

	assert.NilError(t, os.WriteFile(path, kubeConfig, 0o600))
	changed, err := g.Connect()
	assert.NilError(t, err)
	assert.Assert(t, changed)
	first := g.Client()
	var kubeSystem corev1.Namespace
	assert.NilError(t, first.Get(t.Context(), client.ObjectKey{Name: metav1.NamespaceSystem}, &kubeSystem))
	_, err = g.CRDs().List(t.Context(), metav1.ListOptions{})
	assert.NilError(t, err)

	// Rewriting the same bytes keeps the clients.
	assert.NilError(t, os.WriteFile(path, kubeConfig, 0o600))
	changed, err = g.Connect()
	assert.NilError(t, err)
	assert.Assert(t, !changed)
	assert.Assert(t, g.Client() == first)

	// Other bytes build new clients.
	assert.NilError(t, os.WriteFile(path, append(kubeConfig, "\n# changed\n"...), 0o600))
	changed, err = g.Connect()
	assert.NilError(t, err)
	assert.Assert(t, changed)
	assert.Assert(t, g.Client() != first)
}
