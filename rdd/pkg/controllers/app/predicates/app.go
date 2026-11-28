// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package predicates

import (
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/event"
	"sigs.k8s.io/controller-runtime/pkg/predicate"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

// AppSpecOrReadinessChanged passes an App update only when it changes the
// spec, or the status of the Running or KubernetesReady condition. Only those
// changes matter to a reconciler that waits for the App to run with
// Kubernetes ready. Changes to other conditions, and changes to a condition's
// timestamps alone, do not pass.
func AppSpecOrReadinessChanged() predicate.Predicate {
	return predicate.Funcs{
		UpdateFunc: func(e event.UpdateEvent) bool {
			if e.ObjectOld.GetGeneration() != e.ObjectNew.GetGeneration() {
				return true
			}
			oldApp, okOld := e.ObjectOld.(*appv1alpha1.App)
			newApp, okNew := e.ObjectNew.(*appv1alpha1.App)
			if !okOld || !okNew {
				return true
			}
			for _, condition := range []string{appv1alpha1.AppConditionRunning, appv1alpha1.AppConditionKubernetesReady} {
				if conditionStatus(oldApp, condition) != conditionStatus(newApp, condition) {
					return true
				}
			}
			return false
		},
	}
}

// conditionStatus returns the status of app's condition, or "" when app lacks it.
func conditionStatus(app *appv1alpha1.App, conditionType string) metav1.ConditionStatus {
	if condition := apimeta.FindStatusCondition(app.Status.Conditions, conditionType); condition != nil {
		return condition.Status
	}
	return ""
}
