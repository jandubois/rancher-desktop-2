// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package shellprofile

import (
	"testing"

	"gotest.tools/v3/assert"
)

func TestLines(t *testing.T) {
	const dir = "/home/me/.rd2/bin"
	const tool = dir + "/rdd"
	tests := []struct {
		shell, front, back, completion string
	}{
		{"bash", `export PATH="/home/me/.rd2/bin:$PATH"`, `export PATH="$PATH:/home/me/.rd2/bin"`, `eval "$("/home/me/.rd2/bin/rdd" completion bash)"`},
		{"zsh", `export PATH="/home/me/.rd2/bin:$PATH"`, `export PATH="$PATH:/home/me/.rd2/bin"`, `eval "$("/home/me/.rd2/bin/rdd" completion zsh)"`},
		{"fish", `set --export --prepend PATH "/home/me/.rd2/bin"`, `set --export --append PATH "/home/me/.rd2/bin"`, `"/home/me/.rd2/bin/rdd" completion fish | source`},
		{"powershell", `$env:PATH = '/home/me/.rd2/bin' + [IO.Path]::PathSeparator + $env:PATH`, `$env:PATH = $env:PATH + [IO.Path]::PathSeparator + '/home/me/.rd2/bin'`, `& '/home/me/.rd2/bin/rdd' completion powershell | Out-String | Invoke-Expression`},
		{"csh", `setenv PATH "/home/me/.rd2/bin":"$PATH"`, `setenv PATH "$PATH":"/home/me/.rd2/bin"`, ""},
		{"tcsh", `setenv PATH "/home/me/.rd2/bin":"$PATH"`, `setenv PATH "$PATH":"/home/me/.rd2/bin"`, ""},
	}
	assert.Equal(t, len(tests), len(Shells))
	for _, tt := range tests {
		t.Run(tt.shell, func(t *testing.T) {
			line, err := PathLine(tt.shell, dir, true)
			assert.NilError(t, err)
			assert.Equal(t, line, tt.front)
			line, err = PathLine(tt.shell, dir, false)
			assert.NilError(t, err)
			assert.Equal(t, line, tt.back)
			line, err = CompletionLine(tt.shell, tool)
			if tt.completion == "" {
				assert.Error(t, err, "completion scripts aren't available for "+tt.shell)
				return
			}
			assert.NilError(t, err)
			assert.Equal(t, line, tt.completion)
		})
	}
}

func TestWindowsPathToPOSIX(t *testing.T) {
	tests := []struct{ in, want string }{
		{`C:\Users\me\.rd2\bin`, "/c/Users/me/.rd2/bin"},
		{`d:\bin`, "/d/bin"},
		{`C:\Users\me\AppData\Local\rd2\bin`, "/c/Users/me/AppData/Local/rd2/bin"},
		{`\\server\share\bin`, "//server/share/bin"},
	}
	for _, tt := range tests {
		assert.Equal(t, WindowsPathToPOSIX(tt.in), tt.want)
	}
}

func TestPowershellQuotesApostrophe(t *testing.T) {
	line, err := CompletionLine("powershell", `C:\Users\O'Neil\.rd2\bin\rdd.exe`)
	assert.NilError(t, err)
	assert.Equal(t, line, `& 'C:\Users\O''Neil\.rd2\bin\rdd.exe' completion powershell | Out-String | Invoke-Expression`)
}

func TestUnknownShell(t *testing.T) {
	_, err := PathLine("ksh", "/bin", true)
	assert.ErrorContains(t, err, `unknown shell "ksh"`)
	_, err = CompletionLine("ksh", "/bin/rdd")
	assert.ErrorContains(t, err, `unknown shell "ksh"`)
}
