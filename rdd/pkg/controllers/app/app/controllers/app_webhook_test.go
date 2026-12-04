// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"gotest.tools/v3/assert"

	"k8s.io/apimachinery/pkg/api/resource"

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
		{name: "unset selects the default type", vmType: ""},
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

// allVMTypes offers every VM type as available, so that a test reaches the
// mount type check whatever the host.
func allVMTypes() []hostinfo.VMType {
	return []hostinfo.VMType{
		{Name: hostinfo.VMTypeVZ, Available: true},
		{Name: hostinfo.VMTypeQEMU, Available: true},
		{Name: hostinfo.VMTypeKrunkit, Available: true},
		{Name: hostinfo.VMTypeWSL2, Available: true},
	}
}

// rejectingVMType returns a VM type that does not accept mountType.
func rejectingVMType(t *testing.T, mountType string) string {
	t.Helper()
	i := slices.IndexFunc(allVMTypes(), func(vt hostinfo.VMType) bool {
		return !slices.Contains(hostinfo.MountTypes(vt.Name), mountType)
	})
	assert.Assert(t, i >= 0, "every VM type accepts mount type %q", mountType)
	return allVMTypes()[i].Name
}

func TestAppValidator_ValidateCreate_MountType(t *testing.T) {
	t.Parallel()

	v := &AppValidator{detectVMTypes: allVMTypes}
	defaultMount := hostinfo.MountTypes(hostinfo.DefaultVMType())[0]
	vmType := rejectingVMType(t, defaultMount)
	withTypes := func(vmType, mountType string) *v1alpha1.App {
		app := &v1alpha1.App{}
		app.Spec.VirtualMachine.VMType = vmType
		app.Spec.VirtualMachine.MountType = mountType
		return app
	}

	_, err := v.ValidateCreate(t.Context(), withTypes("", ""))
	assert.NilError(t, err, "unset types select the defaults")

	_, err = v.ValidateCreate(t.Context(), withTypes("", defaultMount))
	assert.NilError(t, err, "the default VM type accepts its default mount type")

	_, err = v.ValidateCreate(t.Context(), withTypes(vmType, defaultMount))
	assert.ErrorContains(t, err, fmt.Sprintf("spec.virtualMachine.mountType %q is not supported by vmType %q; supported mount types: %s",
		defaultMount, vmType, strings.Join(hostinfo.MountTypes(vmType), ", ")))
}

// TestAppValidator_ValidateCreate_Disk checks that a new App cannot ask for a
// disk below Lima's default.
func TestAppValidator_ValidateCreate_Disk(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		disk    *resource.Quantity
		wantErr string
	}{
		{name: "size below the minimum is rejected", disk: mustParseQuantity("50Gi"), wantErr: "less than the minimum of 100Gi"},
		{name: "size at the minimum is accepted", disk: mustParseQuantity("100Gi")},
		{name: "size above the minimum is accepted", disk: mustParseQuantity("150Gi")},
		{name: "unset disk is accepted"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			v := &AppValidator{detectVMTypes: allVMTypes}
			app := &v1alpha1.App{}
			app.Spec.VirtualMachine.Disk = tt.disk

			_, err := v.ValidateCreate(t.Context(), app)
			if tt.wantErr != "" {
				assert.ErrorContains(t, err, tt.wantErr)
			} else {
				assert.NilError(t, err)
			}
		})
	}
}

// TestAppValidator_ValidateUpdate_VMTypeRejectsMountType checks that changing
// only the VM type still checks the mount type that the spec already names.
func TestAppValidator_ValidateUpdate_VMTypeRejectsMountType(t *testing.T) {
	t.Parallel()

	v := &AppValidator{detectVMTypes: allVMTypes}
	defaultMount := hostinfo.MountTypes(hostinfo.DefaultVMType())[0]
	oldApp := &v1alpha1.App{}
	oldApp.Spec.VirtualMachine.MountType = defaultMount
	newApp := oldApp.DeepCopy()
	newApp.Spec.VirtualMachine.VMType = rejectingVMType(t, defaultMount)

	_, err := v.ValidateUpdate(t.Context(), oldApp, newApp)
	assert.ErrorContains(t, err, "spec.virtualMachine.mountType")
}

// TestAppValidator_ValidateUpdate_Disk checks that an update cannot shrink the
// disk, and that a size below Lima's default is rejected when the old spec has
// no disk size.
func TestAppValidator_ValidateUpdate_Disk(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		oldDisk *resource.Quantity
		newDisk *resource.Quantity
		wantErr string
	}{
		{name: "shrink is rejected", oldDisk: mustParseQuantity("150Gi"), newDisk: mustParseQuantity("120Gi"), wantErr: "the disk can only grow"},
		{name: "grow is accepted", oldDisk: mustParseQuantity("120Gi"), newDisk: mustParseQuantity("150Gi")},
		{name: "equal size is accepted", oldDisk: mustParseQuantity("150Gi"), newDisk: mustParseQuantity("150Gi")},
		{name: "size below the minimum is rejected when the old disk is unset", newDisk: mustParseQuantity("50Gi"), wantErr: "less than the minimum"},
		{name: "size above the default is accepted when the old disk is unset", newDisk: mustParseQuantity("150Gi")},
		{name: "unset new disk is accepted", oldDisk: mustParseQuantity("150Gi")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			v := &AppValidator{detectVMTypes: allVMTypes}
			oldApp := &v1alpha1.App{}
			oldApp.Spec.VirtualMachine.Disk = tt.oldDisk
			newApp := &v1alpha1.App{}
			newApp.Spec.VirtualMachine.Disk = tt.newDisk

			_, err := v.ValidateUpdate(t.Context(), oldApp, newApp)
			if tt.wantErr != "" {
				assert.ErrorContains(t, err, tt.wantErr)
			} else {
				assert.NilError(t, err)
			}
		})
	}
}
