// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package limatemplates

import (
	"io/fs"
	"testing"

	"gotest.tools/v3/assert"
	"gotest.tools/v3/assert/cmp"
)

func TestAliasesAreCopiesOfTheirTargets(t *testing.T) {
	aliases, err := Aliases()
	assert.NilError(t, err)
	assert.Assert(t, cmp.Contains(aliases, "ubuntu.yaml"))
	for alias, target := range aliases {
		aliasData, err := fs.ReadFile(FS(), alias)
		assert.NilError(t, err)
		targetData, err := fs.ReadFile(FS(), target)
		assert.NilError(t, err)
		assert.Equal(t, string(aliasData), string(targetData), "%s differs from %s", alias, target)
	}
}
