// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"gotest.tools/v3/assert"
)

func TestCommandNames(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("BATS covers the PATHEXT lookup on Windows")
	}
	dir1, dir2 := t.TempDir(), t.TempDir()
	for _, dir := range []string{dir1, dir2} {
		assert.NilError(t, os.WriteFile(filepath.Join(dir, "tool-a"), nil, 0o755))
	}
	assert.NilError(t, os.WriteFile(filepath.Join(dir1, "tool-data"), nil, 0o644))
	assert.NilError(t, os.Mkdir(filepath.Join(dir1, "tool-dir"), 0o755))
	assert.NilError(t, os.WriteFile(filepath.Join(dir1, "other"), nil, 0o755))
	assert.NilError(t, os.Symlink(filepath.Join(dir1, "other"), filepath.Join(dir1, "tool-link")))
	assert.NilError(t, os.Symlink(filepath.Join(dir1, "missing"), filepath.Join(dir1, "tool-broken")))

	dirs := []string{dir1, "", filepath.Join(dir1, "nonexistent"), dir2}
	assert.DeepEqual(t, commandNames(dirs, "tool-"), []string{"tool-a", "tool-link"})
	assert.Equal(t, len(commandNames(dirs, "x")), 0)
}
