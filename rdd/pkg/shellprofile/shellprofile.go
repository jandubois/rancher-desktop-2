// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package shellprofile formats the lines that a shell startup file needs to put
// a directory on PATH and to load the completions of a cobra tool. PATH
// management writes the PATH lines into the startup files, and `rdd
// shell-profile` prints both kinds.
package shellprofile

import (
	"fmt"
	"strings"
)

// Shells lists the shells that this package formats lines for.
var Shells = []string{"bash", "zsh", "fish", "powershell", "csh", "tcsh"}

// PathLine returns the line that adds binDir to PATH in shell, at the front
// when prepend is set and at the back otherwise.
func PathLine(shell, binDir string, prepend bool) (string, error) {
	switch shell {
	case "bash", "zsh":
		if prepend {
			return fmt.Sprintf(`export PATH="%s:$PATH"`, binDir), nil
		}
		return fmt.Sprintf(`export PATH="$PATH:%s"`, binDir), nil
	case "csh", "tcsh":
		if prepend {
			return fmt.Sprintf(`setenv PATH "%s":"$PATH"`, binDir), nil
		}
		return fmt.Sprintf(`setenv PATH "$PATH":"%s"`, binDir), nil
	case "fish":
		op := "--prepend"
		if !prepend {
			op = "--append"
		}
		return fmt.Sprintf(`set --export %s PATH "%s"`, op, binDir), nil
	case "powershell":
		if prepend {
			return fmt.Sprintf(`$env:PATH = %s + [IO.Path]::PathSeparator + $env:PATH`, powershellQuote(binDir)), nil
		}
		return fmt.Sprintf(`$env:PATH = $env:PATH + [IO.Path]::PathSeparator + %s`, powershellQuote(binDir)), nil
	}
	return "", unknownShellError(shell)
}

// WindowsPathToPOSIX returns the Windows path dir in the form that Git Bash
// and MSYS2 use in PATH. The drive letter `C:` becomes `/c`, and backslashes
// become slashes. Those shells split PATH on colons, so a `C:` prefix would
// break the entry in two.
func WindowsPathToPOSIX(dir string) string {
	if len(dir) >= 2 && dir[1] == ':' && ('a' <= dir[0] && dir[0] <= 'z' || 'A' <= dir[0] && dir[0] <= 'Z') {
		dir = "/" + strings.ToLower(dir[:1]) + dir[2:]
	}
	return strings.ReplaceAll(dir, `\`, "/")
}

// CompletionLine returns the line that loads the completion script of the
// cobra tool at toolPath into shell.
func CompletionLine(shell, toolPath string) (string, error) {
	switch shell {
	case "bash", "zsh":
		// Use eval, because in bash 3.2, which macOS ships, `source <(...)`
		// doesn't register any completions.
		return fmt.Sprintf(`eval "$("%s" completion %s)"`, toolPath, shell), nil
	case "fish":
		return fmt.Sprintf(`"%s" completion fish | source`, toolPath), nil
	case "powershell":
		return fmt.Sprintf(`& %s completion powershell | Out-String | Invoke-Expression`, powershellQuote(toolPath)), nil
	case "csh", "tcsh":
		return "", fmt.Errorf("completion scripts aren't available for %s", shell)
	}
	return "", unknownShellError(shell)
}

// powershellQuote returns s as a PowerShell single-quoted string literal.
func powershellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func unknownShellError(shell string) error {
	return fmt.Errorf("unknown shell %q; supported shells: %s", shell, strings.Join(Shells, ", "))
}
