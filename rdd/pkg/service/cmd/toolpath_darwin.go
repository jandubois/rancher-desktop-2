// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package service

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// addToolDirsToPath appends the directories where Homebrew installs QEMU and
// krunkit to PATH. An app that Finder starts gets only the system PATH, and
// the service and the Lima host agents that it starts inherit that PATH.
// Without these directories, neither rdd nor Lima can find the tools that the
// VM types need. They go last so that the system's own tools still win.
func addToolDirsToPath() {
	_ = os.Setenv("PATH", appendDirs(os.Getenv("PATH"), "/opt/homebrew/bin", "/usr/local/bin"))
}

// appendDirs returns the PATH value with each dir added at the end, unless
// path already lists it.
func appendDirs(path string, dirs ...string) string {
	entries := filepath.SplitList(path)
	for _, dir := range dirs {
		if !slices.Contains(entries, dir) {
			entries = append(entries, dir)
		}
	}
	return strings.Join(entries, string(os.PathListSeparator))
}
