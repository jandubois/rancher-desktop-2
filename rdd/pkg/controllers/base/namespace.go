// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package base

import (
	"context"
	"fmt"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
)

// EnsureNamespace creates the namespace called name unless it already exists.
// When owner is not nil, a new namespace gets owner as its controller. An
// existing namespace keeps its owner references.
func EnsureNamespace(ctx context.Context, reader client.Reader, writer client.Writer, name string, owner client.Object, scheme *runtime.Scheme) error {
	err := reader.Get(ctx, client.ObjectKey{Name: name}, &corev1.Namespace{})
	if err == nil {
		return nil
	}
	if !apierrors.IsNotFound(err) {
		return fmt.Errorf("failed to fetch namespace %s: %w", name, err)
	}
	ns := &corev1.Namespace{Name: name}
	if owner != nil {
		if err := ctrl.SetControllerReference(owner, ns, scheme); err != nil {
			return fmt.Errorf("failed to set owner reference on namespace %s: %w", name, err)
		}
	}
	if err := writer.Create(ctx, ns); err != nil && !apierrors.IsAlreadyExists(err) {
		return fmt.Errorf("failed to create namespace %s: %w", name, err)
	}
	return nil
}
