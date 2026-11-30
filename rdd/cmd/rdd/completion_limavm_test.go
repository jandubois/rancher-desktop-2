// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"testing"
	"testing/fstest"

	"gotest.tools/v3/assert"
)

func TestTemplateNamesOfStockTemplates(t *testing.T) {
	fsys := fstest.MapFS{
		"default.yaml":               {},
		"ubuntu-24.04.yaml":          {},
		"experimental/opensuse.yaml": {},
		"_default/mounts.yaml":       {},
		"_images/ubuntu.yaml":        {},
		"README.md":                  {},
		"docker.sh":                  {},
		"experimental/notes.yml":     {},
	}
	assert.DeepEqual(t, templateNames(filePaths(fsys)), []string{
		"template:default",
		"template:experimental/opensuse",
		"template:ubuntu-24.04",
	})
}
