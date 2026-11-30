// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/sirupsen/logrus"
	"github.com/spf13/cobra"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/binlinks"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/cli/help"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/shellprofile"
)

// completionTools are the tools in the bin directory whose completions rdd
// provides. Each one is a cobra program, so it prints its completion script and
// answers completion requests. For nerdctl, rdd prints the script itself (see
// printNerdctlCompletionScript), so a shell can load it while nerdctl can't run
// in the VM.
var completionTools = []string{"rdd", "kubectl", "nerdctl", "docker", "helm"}

func newShellProfileCommand() *cobra.Command {
	command := &cobra.Command{
		Use:   "shell-profile SHELL",
		Short: "Print shell commands that set up PATH and completions",
		Long: help.Doc(`
			Print commands for a shell startup file. --path prints the line
			that puts this instance's bin directory on PATH, and --completions
			prints a line for each of rdd, kubectl, nerdctl, docker and helm
			that loads its completions. The output leaves out any of these
			tools that the bin directory doesn't hold. Rancher Desktop fills
			the bin directory when it starts. On Windows, --path converts the
			bin directory for every shell except powershell with cygpath
			--unix, or to the /c/... form when cygpath isn't on PATH.

			SHELL is bash, zsh, fish, powershell, csh or tcsh. csh and tcsh
			support only --path.

			The example lines run rdd by name, so the bin directory has to be
			on PATH before the shell reaches them. If the startup file doesn't
			put it there first, call rdd by its full path and add --path.

			Examples:
			  # ~/.bashrc
			  eval "$(rdd shell-profile bash --completions)"
			  # ~/.zshrc, after compinit
			  eval "$(rdd shell-profile zsh --completions)"
			  # ~/.config/fish/config.fish
			  rdd shell-profile fish --completions | source
			  # PowerShell $PROFILE
			  rdd shell-profile powershell --completions | Out-String | Invoke-Expression
		`),
		Args:      cobra.MatchAll(cobra.ExactArgs(1), cobra.OnlyValidArgs),
		ValidArgs: shellprofile.Shells,
		RunE:      shellProfileAction,
	}
	command.Flags().Bool("path", false, "Print the line that puts the bin directory on PATH")
	command.Flags().Bool("completions", false, "Print the lines that load the completions of the tools in the bin directory")
	command.MarkFlagsOneRequired("path", "completions")
	return command
}

func shellProfileAction(cmd *cobra.Command, args []string) error {
	shell := args[0]
	binDir := instance.BinDir()
	var lines []string
	if path, _ := cmd.Flags().GetBool("path"); path {
		pathDir := binDir
		if runtime.GOOS == "windows" && shell != "powershell" {
			pathDir = posixPathDir(cmd.Context(), binDir)
		}
		line, err := shellprofile.PathLine(shell, pathDir, true)
		if err != nil {
			return err
		}
		lines = append(lines, line)
	}
	if completions, _ := cmd.Flags().GetBool("completions"); completions {
		completionLines, err := completionLines(shell, binDir)
		if err != nil {
			return err
		}
		if len(completionLines) == 0 {
			logrus.Warnf("%s doesn't hold any of %s yet; Rancher Desktop fills it when it starts", binDir, strings.Join(completionTools, ", "))
		}
		lines = append(lines, completionLines...)
	}
	for _, line := range lines {
		if _, err := fmt.Fprintln(cmd.OutOrStdout(), line); err != nil {
			return err
		}
	}
	return nil
}

// posixPathDir returns the Windows directory dir in the form that a POSIX
// shell for Windows (Git Bash, MSYS2, Cygwin) expects in PATH.
func posixPathDir(ctx context.Context, dir string) string {
	// These shells ship cygpath, which knows the installation's drive prefix,
	// such as /c for Git Bash and MSYS2 and /cygdrive/c for Cygwin.
	if cygpath, err := exec.LookPath("cygpath"); err == nil {
		out, err := exec.CommandContext(ctx, cygpath, "--unix", dir).Output()
		posix := strings.TrimRight(string(out), "\r\n")
		if err == nil && posix != "" {
			return posix
		}
		logrus.Debugf("cygpath --unix %s printed %q, error %v; using the /c form", dir, posix, err)
	}
	return shellprofile.WindowsPathToPOSIX(dir)
}

// completionLines returns the completion line of each tool in completionTools
// that binDir holds.
func completionLines(shell, binDir string) ([]string, error) {
	// Reject a shell without completion support even when binDir is empty.
	if _, err := shellprofile.CompletionLine(shell, ""); err != nil {
		return nil, err
	}
	var lines []string
	for _, tool := range completionTools {
		toolPath := filepath.Join(binDir, tool+binlinks.ExeSuffix(runtime.GOOS))
		// os.Stat follows symlinks, so a dangling link counts as missing.
		if _, err := os.Stat(toolPath); err != nil {
			continue
		}
		line, err := shellprofile.CompletionLine(shell, toolPath)
		if err != nil {
			return nil, err
		}
		lines = append(lines, line)
	}
	return lines, nil
}
