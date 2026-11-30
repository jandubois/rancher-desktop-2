// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package hostinfo

import (
	"os"
	goruntime "runtime"
	"strings"
	"testing"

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
