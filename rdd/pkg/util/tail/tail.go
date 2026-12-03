// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package tail reads log files from the end and optionally follows new output,
// similar to tail -f. It wraps nxadmtail with context cancellation for use in
// CLI commands like rdd service log.
package tail

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"

	"github.com/sirupsen/logrus"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/nxadmtail"
)

// File prints filePath to writer.
//
// If follow is true, it waits for a missing file or directory to appear and
// for new lines at EOF. It also reopens filePath when the file is renamed, so
// it keeps reading across a log rotation. Otherwise it returns at EOF, or at
// once if the file is missing.
func File(ctx context.Context, writer io.Writer, filePath string, follow bool) error {
	config := nxadmtail.Config{
		ReOpen:        follow,
		Follow:        follow,
		MustExist:     !follow,
		CompleteLines: true,
		Logger:        logrus.StandardLogger(),
		// nxadm/tail's file notification watcher gives all tails of a file
		// in a process one event channel, and closes it when any of them
		// stops. A polling tail doesn't use that channel, so it keeps
		// reading when another tail of the file stops, such as Lima's host
		// agent watcher inside rdd.
		Poll: true,
	}
	t, err := nxadmtail.File(filePath, config)
	if !follow && errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	go func() {
		<-ctx.Done()
		_ = t.Stop()
	}()

	for line := range t.Lines {
		fmt.Fprintln(writer, line.Text)
	}
	// The tail closes Lines before it records why it stopped, so at this
	// point Err can still report that the tail is running. Wait returns after
	// the reason is recorded.
	return t.Wait()
}
