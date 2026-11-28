// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package predicates

import (
	"testing"
	"time"

	"gotest.tools/v3/assert"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/event"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
)

func TestAppSpecOrReadinessChanged(t *testing.T) {
	base := &appv1alpha1.App{
		ObjectMeta: metav1.ObjectMeta{Name: "app", Generation: 1},
		Status: appv1alpha1.AppStatus{
			Conditions: []metav1.Condition{
				{Type: appv1alpha1.AppConditionRunning, Status: metav1.ConditionTrue, Reason: "Test"},
				{Type: appv1alpha1.AppConditionKubernetesReady, Status: metav1.ConditionTrue, Reason: "Test"},
				{Type: "Other", Status: metav1.ConditionTrue, Reason: "Test"},
			},
		},
	}
	tests := []struct {
		name   string
		change func(app *appv1alpha1.App)
		want   bool
	}{
		{"generation bump", func(app *appv1alpha1.App) { app.Generation++ }, true},
		{"Running flip", func(app *appv1alpha1.App) { app.Status.Conditions[0].Status = metav1.ConditionFalse }, true},
		{"KubernetesReady flip", func(app *appv1alpha1.App) { app.Status.Conditions[1].Status = metav1.ConditionFalse }, true},
		{"other condition flip", func(app *appv1alpha1.App) { app.Status.Conditions[2].Status = metav1.ConditionFalse }, false},
		{"transition time only", func(app *appv1alpha1.App) {
			app.Status.Conditions[0].LastTransitionTime = metav1.NewTime(time.Unix(1000, 0))
		}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			updated := base.DeepCopy()
			tt.change(updated)
			got := AppSpecOrReadinessChanged().Update(event.UpdateEvent{ObjectOld: base, ObjectNew: updated})
			assert.Equal(t, got, tt.want)
		})
	}
}
