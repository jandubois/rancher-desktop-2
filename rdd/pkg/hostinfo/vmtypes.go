// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

import (
	"fmt"
	"os"
	"os/exec"
	goruntime "runtime"
	"strings"
)

// VM types that spec.virtualMachine.vmType accepts.
const (
	VMTypeVZ      = "vz"
	VMTypeQEMU    = "qemu"
	VMTypeKrunkit = "krunkit"
	VMTypeWSL2    = "wsl2"
)

// VMType describes one hypervisor that the host can offer.
type VMType struct {
	// Name is the value of spec.virtualMachine.vmType that selects it.
	Name string
	// Available is false when the host cannot run this type right now.
	Available bool
	// Reason says why the type is unavailable. It is empty when Available is
	// true.
	Reason string
}

// vmTypeIf reports a type as available when err is nil, and otherwise as
// unavailable for the reason that err gives.
func vmTypeIf(name string, err error) VMType {
	if err != nil {
		return VMType{Name: name, Reason: err.Error()}
	}
	return VMType{Name: name, Available: true}
}

// checkQEMU looks for the QEMU system emulator for the host architecture, so
// that rdd reports qemu as available only when Lima can find the emulator.
// When $QEMU_SYSTEM_<ARCH> is set, Lima runs the executable that it names
// instead of qemu-system-<arch>, and looks a bare name up in PATH.
func checkQEMU() error {
	arch := map[string]string{"arm64": "aarch64", "amd64": "x86_64"}[goruntime.GOARCH]
	if arch == "" {
		return fmt.Errorf("QEMU is not supported on %s", goruntime.GOARCH)
	}
	exe := "qemu-system-" + arch
	if fields := strings.Fields(os.Getenv("QEMU_SYSTEM_" + strings.ToUpper(arch))); len(fields) > 0 {
		exe = fields[0]
	}
	if _, err := exec.LookPath(exe); err != nil {
		return fmt.Errorf("%s not found", exe)
	}
	return nil
}
