// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

import (
	"errors"
	"os/exec"
	goruntime "runtime"
)

// defaultVMType is the VM type that rdd uses on this OS when the App spec
// leaves it unset.
const defaultVMType = VMTypeVZ

// DetectVMTypes lists the types for macOS. vz is part of the system, but
// QEMU and krunkit are separate installs. The platform default stays first,
// because HostInfo promises that order.
func DetectVMTypes() []VMType {
	types := []VMType{
		{Name: defaultVMType, Available: true},
		vmTypeIf(VMTypeQEMU, checkQEMU()),
	}
	// Lima builds its krunkit driver for Apple silicon only.
	if goruntime.GOARCH == "arm64" {
		var err error
		if _, lookErr := exec.LookPath("krunkit"); lookErr != nil {
			err = errors.New("krunkit not found in PATH")
		}
		types = append(types, vmTypeIf(VMTypeKrunkit, err))
	}
	return types
}
