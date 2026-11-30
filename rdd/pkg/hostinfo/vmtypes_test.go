// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

import (
	"os"
	goruntime "runtime"
	"slices"
	"strings"
	"testing"

	"github.com/lima-vm/lima/v2/pkg/driver"
	"github.com/lima-vm/lima/v2/pkg/limatype"
	"github.com/lima-vm/lima/v2/pkg/limayaml"
	"gotest.tools/v3/assert"
)

// qemuEnv names the variable that overrides the QEMU lookup on this host, or
// skips the test on an architecture where checkQEMU does not look for QEMU.
func qemuEnv(t *testing.T) string {
	t.Helper()
	switch goruntime.GOARCH {
	case "arm64":
		return "QEMU_SYSTEM_AARCH64"
	case "amd64":
		return "QEMU_SYSTEM_X86_64"
	}
	t.Skipf("no QEMU lookup on %s", goruntime.GOARCH)
	return ""
}

func TestCheckQEMU(t *testing.T) {
	env := qemuEnv(t)

	exe, err := os.Executable()
	assert.NilError(t, err)
	t.Setenv(env, exe+" -debug")
	assert.NilError(t, checkQEMU(), "an executable named by the override is found")

	t.Setenv(env, "/nonexistent/qemu-system")
	err = checkQEMU()
	assert.Assert(t, err != nil)
	assert.Assert(t, strings.Contains(err.Error(), "/nonexistent/qemu-system not found"), err)
}

func TestDefaultVMType(t *testing.T) {
	assert.Equal(t, DefaultVMType(), DetectVMTypes()[0].Name, "DetectVMTypes lists the default type first")
}

func TestMountTypes(t *testing.T) {
	for _, vmType := range []string{VMTypeVZ, VMTypeQEMU, VMTypeKrunkit, VMTypeWSL2} {
		assert.Assert(t, len(MountTypes(vmType)) > 0, vmType)
	}
	assert.Assert(t, MountTypes("hcs") == nil)
	qemuVirtiofs := slices.Contains(MountTypes(VMTypeQEMU), MountTypeVirtiofs)
	assert.Equal(t, qemuVirtiofs, goruntime.GOOS == "linux", "qemu accepts virtiofs only on Linux")
}

// limaDrivers holds the Lima drivers that rdd builds in on this OS, keyed by
// VM type. Each lima_driver_*_test.go file adds one driver, under the same
// build tags as the matching drivers_*.go file in
// rdd/pkg/controllers/lima/limavm.
var limaDrivers = map[string]driver.Driver{}

// TestMountTypesDefaultMatchesLima checks that the default mount type in
// MountTypes is the one that each Lima driver fills in, so a Lima bump that
// changes a default fails here.
func TestMountTypesDefaultMatchesLima(t *testing.T) {
	assert.Assert(t, len(limaDrivers) > 0)
	for vmType, drv := range limaDrivers {
		t.Run(vmType, func(t *testing.T) {
			cfg, err := limayaml.Load(t.Context(), []byte("vmType: "+vmType+"\n"), "lima.yaml")
			assert.NilError(t, err)
			inst := &limatype.Instance{Dir: t.TempDir(), Config: cfg}
			// Some drivers check the host after they fill the defaults, so
			// the mount type can be set even when Configure fails.
			_, err = drv.Configure(t.Context(), inst)
			assert.Assert(t, inst.Config.MountType != nil, "the %s driver left the mount type unset: %v", vmType, err)
			assert.Equal(t, *inst.Config.MountType, MountTypes(vmType)[0])
		})
	}
}
