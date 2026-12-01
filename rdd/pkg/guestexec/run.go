// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package guestexec

import (
	"bytes"
	"context"
	"fmt"

	"al.essio.dev/pkg/shellescape"
	"github.com/lima-vm/lima/v2/pkg/limatype"
)

// Run runs argv in the named Lima instance as the instance's user and returns
// its output. When the command exits with a nonzero status, Run returns an
// *ssh.ExitError. Stdout and stderr hold the command's output even when Run
// returns an error.
//
// Run connects with the Go SSH client, while Command spawns the ssh binary.
// The container and VM shells connect through StartPTYSession the same way,
// so the daemon reaches a VM by one path for a command and for a shell.
func Run(ctx context.Context, instance string, argv ...string) (stdout, stderr []byte, err error) {
	inst, err := Inspect(ctx, instance)
	if err != nil {
		return nil, nil, err
	}
	return runInInstance(ctx, inst, argv)
}

// runInInstance runs argv in inst over a connection of its own, and closes
// the connection when ctx is done so that a command that hangs can't block
// the caller.
func runInInstance(ctx context.Context, inst *limatype.Instance, argv []string) (stdout, stderr []byte, err error) {
	client, err := dialInstance(ctx, inst)
	if err != nil {
		return nil, nil, err
	}
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return nil, nil, err
	}
	var outBuf, errBuf bytes.Buffer
	session.Stdout = &outBuf
	session.Stderr = &errBuf

	stop := context.AfterFunc(ctx, func() { _ = client.Close() })
	err = session.Run(shellescape.QuoteCommand(argv))
	if !stop() {
		err = fmt.Errorf("failed to run %q in instance %q: %w", argv, inst.Name, ctx.Err())
	}
	return outBuf.Bytes(), errBuf.Bytes(), err
}
