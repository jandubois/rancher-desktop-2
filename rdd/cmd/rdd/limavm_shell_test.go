// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"testing"

	"gotest.tools/v3/assert"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
)

func TestLimaVMProbeSSHWaitsForController(t *testing.T) {
	testCases := []struct {
		name   string
		limaVM limav1alpha1.LimaVM
		want   string
	}{
		{
			name: "restart requested",
			limaVM: limav1alpha1.LimaVM{ObjectMeta: metav1.ObjectMeta{
				Annotations: map[string]string{limav1alpha1.AnnotationRestartRequested: "1"},
			}},
			want: "a restart is pending",
		},
		{
			name:   "restart needed",
			limaVM: limav1alpha1.LimaVM{Status: limav1alpha1.LimaVMStatus{RestartNeeded: true}},
			want:   "a restart is pending",
		},
		{
			name: "running unknown",
			limaVM: limav1alpha1.LimaVM{Status: limav1alpha1.LimaVMStatus{Conditions: []metav1.Condition{{
				Type:   "Running",
				Status: metav1.ConditionUnknown,
				Reason: "Reconciling",
			}}}},
			want: "its Running condition is Unknown",
		},
	}
	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			scheme := k8sruntime.NewScheme()
			assert.NilError(t, limav1alpha1.AddToScheme(scheme))
			tc.limaVM.Name = "vm"
			tc.limaVM.Namespace = "default"
			c := fake.NewClientBuilder().
				WithScheme(scheme).
				WithObjects(&tc.limaVM).
				WithIndex(&limav1alpha1.LimaVM{}, "metadata.name", func(o client.Object) []string {
					return []string{o.GetName()}
				}).
				Build()
			assert.Error(t, limaVMProbeSSH(t.Context(), c, "vm"), tc.want)
		})
	}
}
