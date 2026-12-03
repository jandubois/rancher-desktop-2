// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package guestexec

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/lima-vm/lima/v2/pkg/limatype"
	"github.com/lima-vm/lima/v2/pkg/limatype/filenames"
	"gotest.tools/v3/assert"
)

func TestCommandNoControlMaster(t *testing.T) {
	// Lima's ssh options need the user's private key under $LIMA_HOME/_config.
	limaHome := t.TempDir()
	t.Setenv("LIMA_HOME", limaHome)
	configDir := filepath.Join(limaHome, filenames.ConfigDir)
	assert.NilError(t, os.MkdirAll(configDir, 0o700))
	assert.NilError(t, os.WriteFile(filepath.Join(configDir, filenames.UserPrivateKey), nil, 0o600))

	user := "lima"
	off := false
	inst := &limatype.Instance{
		Dir: filepath.Join(limaHome, "vm"),
		Config: &limatype.LimaYAML{
			User: limatype.User{Name: &user},
			SSH: limatype.SSH{
				LoadDotSSHPubKeys: &off,
				ForwardAgent:      &off,
				ForwardX11:        &off,
				ForwardX11Trusted: &off,
			},
		},
		SSHAddress:   "127.0.0.1",
		SSHLocalPort: 60022,
	}
	usesControlMaster := func(opts Options) bool {
		cmd, err := Command(t.Context(), inst, "true", opts)
		assert.NilError(t, err)
		return slices.ContainsFunc(cmd.Args, func(arg string) bool {
			return strings.HasPrefix(arg, "Control")
		})
	}

	assert.Assert(t, !usesControlMaster(Options{NoControlMaster: true}))
	// guestexec never shares the connection on Windows.
	if runtime.GOOS != "windows" {
		assert.Assert(t, usesControlMaster(Options{}))
	}
}
