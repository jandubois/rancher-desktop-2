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

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/util/nxadmtail"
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
				return File(tailCtx, w, n, tc.follow, AllLines, nxadmtail.DiscardingLogger)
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

func TestLastLinesOffset(t *testing.T) {
	testCases := []struct {
		name     string
		content  string
		lines    int
		expected int64
	}{
		{name: "empty file", content: "", lines: 2, expected: 0},
		{name: "fewer lines than requested", content: "one\ntwo\n", lines: 3, expected: 0},
		{name: "exactly the requested lines", content: "one\ntwo\n", lines: 2, expected: 0},
		{name: "more lines than requested", content: "one\ntwo\nthree\n", lines: 2, expected: 4},
		{name: "zero lines", content: "one\ntwo\n", lines: 0, expected: 8},
		{name: "no trailing newline", content: "one\ntwo\nthree", lines: 2, expected: 4},
		{name: "one line without trailing newline", content: "one\ntwo", lines: 1, expected: 4},
		{name: "empty lines count", content: "one\n\n\n", lines: 2, expected: 4},
	}
	for _, tc := range testCases {
		for _, size := range []int{chunkSize, 1, 3} {
			t.Run(fmt.Sprintf("%s with chunk size %d", tc.name, size), func(t *testing.T) {
				defer func(saved int) { chunkSize = saved }(chunkSize)
				chunkSize = size
				n := filepath.Join(t.TempDir(), "output.log")
				assert.NilError(t, os.WriteFile(n, []byte(tc.content), 0o644))
				file, err := os.Open(n)
				assert.NilError(t, err)
				defer file.Close()
				offset, err := lastLinesOffset(file, tc.lines)
				assert.NilError(t, err)
				assert.Equal(t, tc.expected, offset)
			})
		}
	}
}

func TestFileLastLines(t *testing.T) {
	n := filepath.Join(t.TempDir(), "output.log")
	var content strings.Builder
	for i := range 1000 {
		fmt.Fprintf(&content, "This is line %d\n", i)
	}
	assert.NilError(t, os.WriteFile(n, []byte(content.String()), 0o644))

	var output strings.Builder
	assert.NilError(t, File(t.Context(), &output, n, false, 2, nxadmtail.DiscardingLogger))
	assert.Equal(t, "This is line 998\nThis is line 999\n", output.String())
}

func TestFileLastLinesOfTheFileItOpens(t *testing.T) {
	n := filepath.Join(t.TempDir(), "output.log")
	var content strings.Builder
	for i := range 1000 {
		fmt.Fprintf(&content, "old line %d\n", i)
	}
	assert.NilError(t, os.WriteFile(n, []byte(content.String()), 0o644))
	defer func(saved func()) { lastLinesMeasured = saved }(lastLinesMeasured)
	lastLinesMeasured = func() {
		assert.Check(t, os.Rename(n, n+".1"))
		assert.Check(t, os.WriteFile(n, []byte("new line 0\nnew line 1\nnew line 2\n"), 0o644))
	}

	var output strings.Builder
	assert.NilError(t, File(t.Context(), &output, n, false, 2, nxadmtail.DiscardingLogger))
	assert.Equal(t, "old line 998\nold line 999\n", output.String())
}

func TestFileFollowStartsAtTheLastLines(t *testing.T) {
	n := filepath.Join(t.TempDir(), "output.log")
	assert.NilError(t, os.WriteFile(n, []byte("one\ntwo\nthree\n"), 0o644))
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	r, w := io.Pipe()
	errs := make(chan error, 1)
	go func() {
		errs <- File(ctx, w, n, true, 1, nxadmtail.DiscardingLogger)
		w.Close()
	}()
	line, err := bufio.NewReader(r).ReadString('\n')
	assert.NilError(t, err)
	assert.Equal(t, line, "three\n")
	cancel()
	assert.NilError(t, <-errs)
}

func TestFileFollowPrintsAMissingFileFromItsTop(t *testing.T) {
	dir := t.TempDir()
	n := filepath.Join(dir, "output.log")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	r, w := io.Pipe()
	errs := make(chan error, 1)
	go func() {
		errs <- File(ctx, w, n, true, 1, nxadmtail.DiscardingLogger)
		w.Close()
	}()
	// Give File time to find the file missing before it appears.
	time.Sleep(100 * time.Millisecond)
	temp := filepath.Join(dir, "output.tmp")
	assert.NilError(t, os.WriteFile(temp, []byte("one\ntwo\nthree\n"), 0o644))
	assert.NilError(t, os.Rename(temp, n))
	line, err := bufio.NewReader(r).ReadString('\n')
	assert.NilError(t, err)
	assert.Equal(t, line, "one\n")
	// File writes the next lines too; closing the reader lets those writes
	// fail instead of blocking.
	assert.NilError(t, r.Close())
	cancel()
	assert.NilError(t, <-errs)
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
	err := File(ctx, io.Discard, filepath.Join(dir, "output.log"), true, AllLines, nxadmtail.DiscardingLogger)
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
		errs <- File(ctx, w, n, true, AllLines, nxadmtail.DiscardingLogger)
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

func TestFileFollowPrintsTheRestOfARenamedFile(t *testing.T) {
	n := filepath.Join(t.TempDir(), "output.log")
	assert.NilError(t, os.WriteFile(n, nil, 0o644))
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	r, w := io.Pipe()
	errs := make(chan error, 1)
	go func() {
		errs <- File(ctx, w, n, true, AllLines, nxadmtail.DiscardingLogger)
		w.Close()
	}()
	// Let the tail reach the end of the file and its watcher poll once. On
	// Windows, the watcher reads the file's identity at its first poll, so it
	// would miss a rename before then. Then write to the file and rotate it
	// between two polls, so that the watcher reports only the rename.
	time.Sleep(300 * time.Millisecond)
	f, err := os.OpenFile(n, os.O_APPEND|os.O_WRONLY, 0)
	assert.NilError(t, err)
	_, err = f.WriteString("last line\nunfinished line")
	assert.NilError(t, err)
	assert.NilError(t, f.Close())
	assert.NilError(t, os.Rename(n, n+".1"))
	assert.NilError(t, os.WriteFile(n, []byte("first line of the new file\n"), 0o644))
	reader := bufio.NewReader(r)
	for _, expected := range []string{"last line\n", "unfinished line\n", "first line of the new file\n"} {
		line, err := reader.ReadString('\n')
		assert.NilError(t, err, "File returned before it printed %q", expected)
		assert.Equal(t, line, expected)
	}
	cancel()
	assert.NilError(t, <-errs)
}

func TestFileMissingWithoutFollow(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var output strings.Builder
	start := time.Now()
	err := File(ctx, &output, filepath.Join(t.TempDir(), "missing.log"), false, 2, nxadmtail.DiscardingLogger)
	assert.NilError(t, err)
	assert.Equal(t, "", output.String())
	assert.Assert(t, time.Since(start) < time.Second, "File took %s", time.Since(start))
}
