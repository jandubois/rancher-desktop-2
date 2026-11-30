// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"testing"

	"gotest.tools/v3/assert"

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
