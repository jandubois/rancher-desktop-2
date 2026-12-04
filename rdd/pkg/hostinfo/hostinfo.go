// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package hostinfo detects what the host can give a VM. That covers the CPU
// count, the total memory and the VM types that it can run. The HostInfo CRD
// Status shows these to the GUI, and the App admission webhooks enforce them.
// Both use the checks in this package, so they judge the host by the same
// rules.
package hostinfo

import (
	goruntime "runtime"

	"github.com/pbnjay/memory"
)

// HostInfo holds the detected host limits and VM types.
type HostInfo struct {
	// CPUs is the number of logical CPUs on the host.
	CPUs int
	// Memory is the total host memory in bytes.
	Memory int64
	// VMTypes lists the VM types that this host offers, usable or not.
	VMTypes []VMType
}

// Detect reads the host CPU count, total memory and VM types.
func Detect() HostInfo {
	return HostInfo{
		CPUs:    goruntime.NumCPU(),
		Memory:  int64(memory.TotalMemory()),
		VMTypes: DetectVMTypes(),
	}
}
