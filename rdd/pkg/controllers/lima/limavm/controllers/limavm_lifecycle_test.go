// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/lima-vm/lima/v2/pkg/limatype"
	"github.com/lima-vm/lima/v2/pkg/limatype/filenames"
	"gotest.tools/v3/assert"
)

func TestWSL2RegistrationIsOrphaned(t *testing.T) {
	// newDir returns a fresh instance directory, optionally containing the
	// WSL2 root disk so the predicate sees a registration with its disk intact.
	newDir := func(t *testing.T, withDisk bool) string {
		t.Helper()
		dir := t.TempDir()
		if withDisk {
			assert.NilError(t, os.WriteFile(filepath.Join(dir, wsl2RootDisk), []byte("vhdx"), 0o644))
		}
		return dir
	}

	t.Run("registered WSL2 distro with a missing disk is orphaned", func(t *testing.T) {
		inst := &limatype.Instance{Dir: newDir(t, false), VMType: limatype.WSL2, Status: limatype.StatusStopped}
		assert.Assert(t, wsl2RegistrationIsOrphaned(inst))
	})

	t.Run("registered WSL2 distro with its disk present is healthy", func(t *testing.T) {
		inst := &limatype.Instance{Dir: newDir(t, true), VMType: limatype.WSL2, Status: limatype.StatusStopped}
		assert.Assert(t, !wsl2RegistrationIsOrphaned(inst))
	})

	t.Run("uninitialized WSL2 distro is not orphaned (fresh import pending)", func(t *testing.T) {
		inst := &limatype.Instance{Dir: newDir(t, false), VMType: limatype.WSL2, Status: limatype.StatusUninitialized}
		assert.Assert(t, !wsl2RegistrationIsOrphaned(inst))
	})

	t.Run("non-WSL2 instance with a missing disk is not orphaned", func(t *testing.T) {
		inst := &limatype.Instance{Dir: newDir(t, false), VMType: limatype.QEMU, Status: limatype.StatusStopped}
		assert.Assert(t, !wsl2RegistrationIsOrphaned(inst))
	})
}

func TestGrowDisk(t *testing.T) {
	const mib = 1 << 20

	// newInstance returns an instance that asks for wantSize, with a sparse raw
	// disk of diskSize, or no disk file when diskSize is 0.
	newInstance := func(t *testing.T, diskSize, wantSize int64) *limatype.Instance {
		t.Helper()
		dir := t.TempDir()
		if diskSize > 0 {
			disk := filepath.Join(dir, filenames.Disk)
			assert.NilError(t, os.WriteFile(disk, nil, 0o644))
			assert.NilError(t, os.Truncate(disk, diskSize))
		}
		return &limatype.Instance{Name: "test", Dir: dir, Disk: wantSize}
	}
	diskSize := func(t *testing.T, inst *limatype.Instance) int64 {
		t.Helper()
		fi, err := os.Stat(filepath.Join(inst.Dir, filenames.Disk))
		assert.NilError(t, err)
		return fi.Size()
	}

	t.Run("no disk file", func(t *testing.T) {
		inst := newInstance(t, 0, 2*mib)
		assert.NilError(t, growDisk(context.Background(), inst))
	})

	t.Run("grows a smaller disk", func(t *testing.T) {
		inst := newInstance(t, mib, 2*mib)
		assert.NilError(t, growDisk(context.Background(), inst))
		assert.Equal(t, diskSize(t, inst), int64(2*mib))
	})

	t.Run("leaves a disk of the same size", func(t *testing.T) {
		inst := newInstance(t, 2*mib, 2*mib)
		assert.NilError(t, growDisk(context.Background(), inst))
		assert.Equal(t, diskSize(t, inst), int64(2*mib))
	})

	t.Run("rounds a size up to whole sectors", func(t *testing.T) {
		inst := newInstance(t, mib, 2*mib+1)
		assert.NilError(t, growDisk(context.Background(), inst))
		assert.Equal(t, diskSize(t, inst), int64(2*mib+512))
		assert.NilError(t, growDisk(context.Background(), inst))
		assert.Equal(t, diskSize(t, inst), int64(2*mib+512))
	})

	t.Run("refuses to shrink a disk", func(t *testing.T) {
		inst := newInstance(t, 2*mib, mib)
		assert.ErrorContains(t, growDisk(context.Background(), inst), "cannot shrink")
		assert.Equal(t, diskSize(t, inst), int64(2*mib))
	})
}
