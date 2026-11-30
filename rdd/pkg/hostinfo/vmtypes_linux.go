// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

// defaultVMType is the VM type that rdd uses on this OS when the App spec
// leaves it unset.
const defaultVMType = VMTypeQEMU

// DetectVMTypes lists the types for Linux, where QEMU is the only choice.
func DetectVMTypes() []VMType {
	return []VMType{vmTypeIf(defaultVMType, checkQEMU())}
}
