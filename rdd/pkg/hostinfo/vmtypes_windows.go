// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

// defaultVMType is the VM type that rdd uses on this OS when the App spec
// leaves it unset.
const defaultVMType = VMTypeWSL2

// DetectVMTypes lists the types for Windows, where wsl2 is the only one with
// a guest image.
func DetectVMTypes() []VMType {
	return []VMType{{Name: defaultVMType, Available: true}}
}
