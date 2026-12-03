// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

// Package limatemplates provides Lima's stock templates. The rdd Makefile copies
// them out of the pinned Lima module.
package limatemplates

import (
	"embed"
	"fmt"
	"io/fs"
	"strings"
)

// templates holds the copy of Lima's templates directory in lima/ and the list
// of its aliases in aliases.txt. The "all:" prefix keeps the _images and
// _default directories, which go:embed would otherwise skip.
//
//go:embed all:templates
var templates embed.FS

// FS returns the stock templates, rooted at Lima's templates directory, so a
// template's path matches its `template:` name plus the extension, e.g.
// "_images/ubuntu-24.04.yaml".
func FS() fs.FS {
	sub, err := fs.Sub(templates, "templates/lima")
	if err != nil {
		// fs.Sub fails only for an invalid directory name.
		panic(err)
	}
	return sub
}

// Aliases returns the stock templates that Lima keeps as symlinks, as a map
// from each alias's path, such as "ubuntu.yaml", to its target's path, such as
// "ubuntu-26.10.yaml". Both paths are in FS, and the alias holds a copy of its
// target.
func Aliases() (map[string]string, error) {
	data, err := templates.ReadFile("templates/aliases.txt")
	if err != nil {
		return nil, err
	}
	aliases := map[string]string{}
	for line := range strings.Lines(string(data)) {
		alias, target, ok := strings.Cut(strings.TrimSuffix(line, "\n"), "\t")
		if !ok || alias == "" || target == "" {
			return nil, fmt.Errorf("malformed line in the template alias list: %q", line)
		}
		aliases[alias] = target
	}
	return aliases, nil
}
