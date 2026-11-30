// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"testing"

	"gotest.tools/v3/assert"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/hostinfo"
)

func TestAppValidator_validateVMType(t *testing.T) {
	t.Parallel()

	v := &AppValidator{detectVMTypes: func() []hostinfo.VMType {
		return []hostinfo.VMType{
			{Name: "vz", Available: true},
			{Name: "qemu", Reason: "qemu-system-aarch64 not found in PATH"},
		}
	}}

	tests := []struct {
		name    string
		vmType  string
		wantErr string
	}{
		{name: "unset leaves the choice to Lima", vmType: ""},
		{name: "available type is accepted", vmType: "vz"},
		{
			name:    "unavailable type is rejected with the reason",
			vmType:  "qemu",
			wantErr: `spec.virtualMachine.vmType "qemu" is not available on this host: qemu-system-aarch64 not found in PATH`,
		},
		{
			name:    "type the host does not offer is rejected",
			vmType:  "wsl2",
			wantErr: `spec.virtualMachine.vmType "wsl2" is not supported on this host`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			err := v.validateVMType(tt.vmType)
			if tt.wantErr == "" {
				assert.NilError(t, err)
			} else {
				assert.Error(t, err, tt.wantErr)
			}
		})
	}
}

// A VM type that stops being available after it was chosen must not block
// other updates, or the App could not even start or stop.
func TestAppValidator_ValidateUpdate_UnchangedUnavailableVMType(t *testing.T) {
	t.Parallel()

	v := &AppValidator{detectVMTypes: func() []hostinfo.VMType {
		return []hostinfo.VMType{
			{Name: "vz", Available: true},
			{Name: "qemu", Reason: "qemu-system-aarch64 not found"},
		}
	}}
	withType := func(vmType string) *v1alpha1.App {
		app := &v1alpha1.App{}
		app.Spec.VirtualMachine.VMType = vmType
		return app
	}

	_, err := v.ValidateUpdate(t.Context(), withType("qemu"), withType("qemu"))
	assert.NilError(t, err, "an unchanged type is not checked again")

	_, err = v.ValidateUpdate(t.Context(), withType("vz"), withType("qemu"))
	assert.ErrorContains(t, err, "is not available on this host", "a changed type is checked")

	_, err = v.ValidateCreate(t.Context(), withType("qemu"))
	assert.ErrorContains(t, err, "is not available on this host", "a new App's type is checked")
}
