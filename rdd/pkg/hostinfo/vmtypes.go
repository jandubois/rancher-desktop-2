// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

import (
	"fmt"
	"os"
	"os/exec"
	goruntime "runtime"
	"slices"
	"strings"
)

// VM types that spec.virtualMachine.vmType accepts.
const (
	VMTypeVZ      = "vz"
	VMTypeQEMU    = "qemu"
	VMTypeKrunkit = "krunkit"
	VMTypeWSL2    = "wsl2"
)

// Mount types that spec.virtualMachine.mountType accepts.
const (
	MountTypeVirtiofs     = "virtiofs"
	MountType9p           = "9p"
	MountTypeReverseSSHFS = "reverse-sshfs"
	MountTypeWSL2         = "wsl2"
)

// DefaultVMType returns the VM type that rdd uses when the App spec leaves it
// unset. DetectVMTypes lists the same type first.
func DefaultVMType() string {
	return defaultVMType
}

// MountTypes lists the mount types that Lima accepts for vmType on this OS,
// with rdd's default first. It returns nil for a VM type without mount types.
func MountTypes(vmType string) []string {
	switch vmType {
	case VMTypeVZ, VMTypeKrunkit:
		return []string{MountTypeVirtiofs, MountTypeReverseSSHFS}
	case VMTypeQEMU:
		// Lima's QEMU driver supports virtiofs only on a Linux host.
		if goruntime.GOOS == "linux" {
			return []string{MountType9p, MountTypeReverseSSHFS, MountTypeVirtiofs}
		}
		return []string{MountType9p, MountTypeReverseSSHFS}
	case VMTypeWSL2:
		return []string{MountTypeWSL2}
	}
	return nil
}

// CheckVMType returns nil when types lists vmType as available. Otherwise it
// returns an error whose text starts with the quoted type, for the caller to
// prefix with the name of the field that set it.
func CheckVMType(types []VMType, vmType string) error {
	for _, t := range types {
		if t.Name != vmType {
			continue
		}
		if !t.Available {
			return fmt.Errorf("%q is not available on this host: %s", vmType, t.Reason)
		}
		return nil
	}
	return fmt.Errorf("%q is not supported on this host", vmType)
}

// CheckMountType returns an error when vmType does not accept mountType. An
// empty mount type selects the VM type's default. The error text starts with
// the quoted mount type, for the caller to prefix with the name of the field
// that set it.
func CheckMountType(vmType, mountType string) error {
	if mountType == "" {
		return nil
	}
	accepted := MountTypes(vmType)
	if slices.Contains(accepted, mountType) {
		return nil
	}
	return fmt.Errorf("%q is not supported by vmType %q; supported mount types: %s",
		mountType, vmType, strings.Join(accepted, ", "))
}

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
