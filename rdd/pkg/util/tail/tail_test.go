// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors
package tail

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	upstream "github.com/nxadm/tail"
	"golang.org/x/sync/errgroup"
	"gotest.tools/v3/assert"
)

func TestFile(t *testing.T) {
	const expected = "This is the last line of text"

	testCases := []struct {
		name    string
		follow  bool
		prepare func(w io.WriteCloser) error
		finish  func(w io.WriteCloser) error
	}{
		{
			name:   "do not follow",
			follow: false,
			prepare: func(w io.WriteCloser) error {
				for i := range 1000 {
					_, err := fmt.Fprintf(w, "This is line %d with some length\n", i)
					if err != nil {
						return err
					}
				}
				_, err := fmt.Fprintln(w, expected)
				return err
			},
			finish: func(w io.WriteCloser) error {
				return w.Close()
			},
		},
		{
			name:   "follow",
			follow: true,
			prepare: func(w io.WriteCloser) error {
				for i := range 100 {
					_, err := fmt.Fprintf(w, "This is line %d in the first block\n", i)
					if err != nil {
						return err
					}
				}
				return nil
			},
			finish: func(w io.WriteCloser) error {
				defer w.Close()
				for i := range 100 {
					_, err := fmt.Fprintf(w, "This is line %d in the second block\n", i)
					if err != nil {
						return err
					}
				}
				_, err := fmt.Fprintln(w, expected)
				return err
			},
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			n := filepath.Join(t.TempDir(), "output.log")
			f, err := os.Create(n)
			assert.NilError(t, err, "failed to create test file")
			defer f.Close()
			r, w := io.Pipe()

			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()

			// Across a bunch of goroutines, we need to:
			// - Set up the scanner
			// - Run the `prepare` function
			// - Run File until it gets stuck
			// - Run the `finish` function
			// - Run File until it gets stuck (again)
			// - End the File context (so it ends)
			// - Check that the last line was the expected output

			lastLine := "initial value"
			lines := make(chan string)
			scanner := bufio.NewScanner(r)
			go func() {
				defer close(lines)
				for scanner.Scan() {
					lines <- scanner.Text()
				}
			}()
			// waitForStuck returns once File has stopped printing lines. Its
			// timeout has to be longer than nxadm/tail's polling interval.
			waitForStuck := func() {
				for {
					select {
					case lastLine = <-lines:
					case <-time.After(500 * time.Millisecond):
						return
					}
				}
			}

			tailCtx, done := context.WithCancel(ctx)
			assert.NilError(t, tc.prepare(f))
			wg, tailCtx := errgroup.WithContext(tailCtx)
			wg.Go(func() error {
				return File(tailCtx, w, n, tc.follow)
			})
			waitForStuck()
			assert.NilError(t, tc.finish(f))
			waitForStuck()
			done()

			// Close the writer, so the scanner knows we're done.
			assert.NilError(t, w.Close())
			assert.NilError(t, wg.Wait(), "failed to wait for cleanup")
			assert.Equal(t, expected, lastLine)
		})
	}
}

func TestFileFollowUnreadableDirectory(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("file permissions don't stop this user from reading the directory")
	}
	dir := t.TempDir()
	assert.NilError(t, os.Chmod(dir, 0))
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	err := File(ctx, io.Discard, filepath.Join(dir, "output.log"), true)
	assert.ErrorIs(t, err, fs.ErrPermission)
}

func TestFileFollowsAfterAnotherTailOfTheFileStops(t *testing.T) {
	n := filepath.Join(t.TempDir(), "output.log")
	f, err := os.Create(n)
	assert.NilError(t, err)
	defer f.Close()
	other, err := upstream.TailFile(n, upstream.Config{Follow: true, Logger: upstream.DiscardingLogger})
	assert.NilError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	r, w := io.Pipe()
	errs := make(chan error, 1)
	go func() {
		errs <- File(ctx, w, n, true)
		w.Close()
	}()
	// Let both tails reach the end of the file and wait there.
	time.Sleep(200 * time.Millisecond)
	assert.NilError(t, other.Stop())
	_, err = f.WriteString("written after the other tail stopped\n")
	assert.NilError(t, err)
	line, err := bufio.NewReader(r).ReadString('\n')
	assert.NilError(t, err, "File returned before it printed the line")
	assert.Equal(t, line, "written after the other tail stopped\n")
	cancel()
	assert.NilError(t, <-errs)
}

func TestFileMissingWithoutFollow(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var output strings.Builder
	start := time.Now()
	err := File(ctx, &output, filepath.Join(t.TempDir(), "missing.log"), false)
	assert.NilError(t, err)
	assert.Equal(t, "", output.String())
	assert.Assert(t, time.Since(start) < time.Second, "File took %s", time.Since(start))
}
