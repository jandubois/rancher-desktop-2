// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package tail reads log files from the end and optionally follows new output,
// similar to tail -f. It wraps nxadmtail with context cancellation for CLI
// commands like rdd service log and for the limavm logs endpoint.
package tail

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/nxadmtail"
)

// AllLines makes File print the whole file.
const AllLines = -1

// chunkSize is how many bytes lastLinesOffset reads at a time; tests shrink it
// to make lines straddle chunk boundaries.
var chunkSize = 64 * 1024

// lastLinesMeasured runs after File measures where the last lines start;
// tests use it to rotate the file between that measurement and the read.
var lastLinesMeasured = func() {}

// File prints filePath to writer, starting with the file's last N lines,
// where N is the value of lines, or with the whole file for AllLines.
//
// If follow is true, it waits for a missing file or directory to appear and
// for new lines at EOF. It also reopens filePath when the file is renamed, so
// it keeps reading across a log rotation. Otherwise it returns at EOF, or at
// once if the file is missing.
func File(ctx context.Context, writer io.Writer, filePath string, follow bool, lines int, logger nxadmtail.Logger) error {
	config := nxadmtail.Config{
		ReOpen:        follow,
		Follow:        follow,
		MustExist:     !follow,
		CompleteLines: true,
		Logger:        logger,
		// nxadm/tail's file notification watcher gives all tails of a file
		// in a process one event channel, and closes it when any of them
		// stops. A polling tail doesn't use that channel, so it keeps
		// reading when another tail of the file stops, such as Lima's host
		// agent watcher inside rdd.
		Poll: true,
	}
	if lines >= 0 {
		_, err := os.Stat(filePath)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		// Measuring the offset on the file passed to LocationFunc, and not
		// on filePath, keeps the offset correct even when a rotation
		// replaces filePath before nxadmtail opens it. nxadmtail seeks only
		// on its first open, so a file that replaces this one after a
		// rotation is read from its top. When filePath is missing,
		// LocationFunc stays unset, so the file is read from its top once
		// it appears.
		if err == nil {
			config.LocationFunc = func(file *os.File) (nxadmtail.SeekInfo, error) {
				offset, err := lastLinesOffset(file, lines)
				lastLinesMeasured()
				return nxadmtail.SeekInfo{Offset: offset, Whence: io.SeekStart}, err
			}
		}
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

// lastLinesOffset returns the offset of the first byte of the last N lines
// of file, where N is the value of lines. A final line without a trailing
// newline counts as a line, and a trailing newline does not start an empty
// one.
func lastLinesOffset(file *os.File, lines int) (int64, error) {
	info, err := file.Stat()
	if err != nil {
		return 0, err
	}
	end := info.Size()
	if end == 0 || lines == 0 {
		return end, nil
	}
	buf := make([]byte, chunkSize)
	// Skip a trailing newline. It ends the last line, but the loop below
	// finds where each line starts by the newline in front of it.
	if _, err := file.ReadAt(buf[:1], end-1); err != nil {
		return 0, err
	}
	if buf[0] == '\n' {
		end--
	}
	count := 0
	for end > 0 {
		start := max(0, end-int64(chunkSize))
		chunk := buf[:end-start]
		if _, err := file.ReadAt(chunk, start); err != nil {
			return 0, err
		}
		for i := len(chunk) - 1; i >= 0; i-- {
			if chunk[i] == '\n' {
				count++
				if count == lines {
					return start + int64(i) + 1, nil
				}
			}
		}
		end = start
	}
	return 0, nil
}
