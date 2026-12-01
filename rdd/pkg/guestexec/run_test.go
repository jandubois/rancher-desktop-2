// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package guestexec

import (
	"context"
	"errors"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"gotest.tools/v3/assert"
)

func TestRun(t *testing.T) {
	srv, inst := newTestServer(t, nil)
	srv.skipInput.Store(true)
	stdout, stderr, err := runInInstance(t.Context(), inst, []string{"echo", "it's here"})
	assert.NilError(t, err)
	assert.Equal(t, string(stdout), `ran echo 'it'"'"'s here'`+"\r\n")
	assert.Equal(t, string(stderr), "stderr")
}

func TestRunReturnsExitStatus(t *testing.T) {
	srv, inst := newTestServer(t, nil)
	srv.skipInput.Store(true)
	srv.exitStatus.Store(3)
	stdout, _, err := runInInstance(t.Context(), inst, []string{"false"})
	var exitErr *ssh.ExitError
	assert.Assert(t, errors.As(err, &exitErr), "error %v", err)
	assert.Equal(t, exitErr.ExitStatus(), 3)
	assert.Equal(t, string(stdout), "ran false\r\n")
}

func TestRunHonorsCancel(t *testing.T) {
	// Run doesn't send any input. Without skipInput, the server reads the end
	// of the input and returns without sending an exit status or closing the
	// channel, so only the cancel can end Run.
	_, inst := newTestServer(t, nil)
	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(100*time.Millisecond, cancel)
	done := make(chan error, 1)
	go func() {
		_, _, err := runInInstance(ctx, inst, []string{"sleep"})
		done <- err
	}()
	select {
	case err := <-done:
		assert.Assert(t, errors.Is(err, context.Canceled), "error %v", err)
	case <-time.After(5 * time.Second):
		assert.Assert(t, false, "Run outlived its context")
	}
}
