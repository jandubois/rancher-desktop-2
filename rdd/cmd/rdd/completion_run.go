// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"

	"github.com/spf13/cobra"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
)

// completeRun answers the completion request for `rdd run`. words are the
// words after run, and the last one is the word being completed. It completes
// the command name from the bin directory and PATH. After one of
// completionTools, it passes the request to that tool. It never starts the
// App, unlike `rdd run`.
func completeRun(request string, words []string) {
	if len(words) == 0 {
		words = []string{""}
	}
	typed, toComplete := words[:len(words)-1], words[len(words)-1]
	// runAction drops a leading "--" too.
	if len(typed) > 0 && typed[0] == "--" {
		typed = typed[1:]
	}
	// The Default directive lets the shell fall back to file names, so
	// `rdd run ./script` still completes.
	if len(typed) == 0 {
		dirs := append([]string{instance.BinDir()}, filepath.SplitList(os.Getenv("PATH"))...)
		printCompletions(commandNames(dirs, toComplete), cobra.ShellCompDirectiveDefault)
		return
	}
	// Only a known cobra tool gets the completion request. Any other command
	// would run with the words typed so far as its arguments, as in
	// `rdd run rm -rf foo<TAB>`.
	if !slices.Contains(completionTools, typed[0]) {
		printCompletions(nil, cobra.ShellCompDirectiveDefault)
		return
	}
	if err := setupRunEnv(); err != nil {
		printCompletions(nil, cobra.ShellCompDirectiveDefault)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), completionListTimeout)
	defer cancel()
	// exec.CommandContext looks the name up on PATH, so it must follow
	// setupRunEnv.
	args := append(append([]string{request}, typed[1:]...), toComplete)
	toolCmd := exec.CommandContext(ctx, typed[0], args...)
	// Stdin stays unset, because during completion the terminal is stdin, and
	// the tool could read the keys that the user types while it runs.
	toolCmd.Stdout = os.Stdout
	toolCmd.Stderr = os.Stderr
	// A tool that can't start, or that the timeout kills, doesn't print a
	// directive, so the shell completes file names.
	_ = toolCmd.Run()
}

// commandNames returns the names of the executables in dirs that start with
// prefix, each once and sorted. On Windows the names leave out the extension,
// because a user types a command without it.
func commandNames(dirs []string, prefix string) []string {
	var names []string
	for _, dir := range dirs {
		if dir == "" {
			continue
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			// Check the prefix first, to stat only the files that can match.
			// On Windows the name is the file name minus its extension, so a
			// file name without the prefix can't give a name with it.
			if !strings.HasPrefix(entry.Name(), prefix) {
				continue
			}
			name, ok := executableName(filepath.Join(dir, entry.Name()))
			if ok && strings.HasPrefix(name, prefix) {
				names = append(names, name)
			}
		}
	}
	slices.Sort(names)
	return slices.Compact(names)
}

// executableName returns the command name that runs path, and whether path is
// an executable at all.
func executableName(path string) (string, bool) {
	base := filepath.Base(path)
	if runtime.GOOS == "windows" {
		ext := filepath.Ext(base)
		if ext == "" {
			return "", false
		}
		pathExt := os.Getenv("PATHEXT")
		if pathExt == "" {
			pathExt = ".COM;.EXE;.BAT;.CMD"
		}
		for _, allowed := range filepath.SplitList(pathExt) {
			if strings.EqualFold(ext, allowed) {
				return strings.TrimSuffix(base, ext), true
			}
		}
		return "", false
	}
	// os.Stat follows symlinks, so a dangling link doesn't count.
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0o111 == 0 {
		return "", false
	}
	return base, true
}
