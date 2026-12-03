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

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/binlinks"
)

func TestCompletionLinesSkipsMissingTools(t *testing.T) {
	binDir := t.TempDir()
	exe := binlinks.ExeSuffix(runtime.GOOS)
	for _, tool := range []string{"rdd", "docker"} {
		assert.NilError(t, os.WriteFile(filepath.Join(binDir, tool+exe), nil, 0o755))
	}
	if runtime.GOOS != "windows" {
		assert.NilError(t, os.Symlink(filepath.Join(binDir, "missing"), filepath.Join(binDir, "kubectl")))
	}

	lines, err := completionLines("fish", binDir)
	assert.NilError(t, err)
	assert.DeepEqual(t, lines, []string{
		`"` + filepath.Join(binDir, "rdd"+exe) + `" completion fish | source`,
		`"` + filepath.Join(binDir, "docker"+exe) + `" completion fish | source`,
	})
}

func TestCompletionLinesRejectsTcsh(t *testing.T) {
	_, err := completionLines("tcsh", t.TempDir())
	assert.Error(t, err, "completion scripts aren't available for tcsh")
}
