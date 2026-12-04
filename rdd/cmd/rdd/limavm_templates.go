// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"fmt"
	"regexp"
	"slices"

	"github.com/sirupsen/logrus"
	"github.com/spf13/cobra"

	corev1 "k8s.io/api/core/v1"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/limatemplates"
	service "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/service/cmd"
)

// versionedTemplateName matches a template name that ends in a version number,
// such as fedora-45 or ubuntu-24.04.
var versionedTemplateName = regexp.MustCompile(`-\d+(\.\d+)*$`)

func newLimaVMTemplatesCommand() *cobra.Command {
	var all bool
	command := &cobra.Command{
		Use:   "templates",
		Short: "List the names of the Lima templates",
		Long: `List the names of the Lima templates, one per line and without the template: prefix. "rdd limavm create NAME template:NAME" accepts each of them.

By default the list leaves out the names that end in a version number, such as fedora-45 and ubuntu-24.04. Most distributions also have a name without a version, such as fedora, which is an alias of one of the versioned templates. With --all, the list includes the versioned names and leaves out the aliases, because each alias is a copy of another template in the list.

The names come from the template library in the lima-templates namespace. It holds Lima's stock templates and any library ConfigMaps that users added. When the control plane is not running, the command lists only the stock templates that rdd embeds, without starting the control plane.`,
		Args:              cobra.NoArgs,
		ValidArgsFunction: cobra.NoFileCompletions,
		RunE: func(cmd *cobra.Command, _ []string) error {
			paths, err := templateLibraryPathsOrStock(cmd.Context())
			if err != nil {
				return err
			}
			var aliases map[string]string
			if all {
				if aliases, err = limatemplates.Aliases(); err != nil {
					return err
				}
			}
			for _, name := range listedTemplateNames(paths, aliases, all) {
				if _, err := fmt.Fprintln(cmd.OutOrStdout(), name); err != nil {
					return err
				}
			}
			return nil
		},
	}
	command.Flags().BoolVar(&all, "all", false, "List the versioned names too, and leave out the aliases")
	return command
}

// templateLibraryPathsOrStock returns the template paths of the library in the
// running control plane, or of the embedded stock templates when the control
// plane is not running.
func templateLibraryPathsOrStock(ctx context.Context) ([]string, error) {
	if !service.Running() {
		logrus.Warnf("%q control plane is not running; listing only the stock templates, not the ones added to the library", instance.Name())
		return filePaths(limatemplates.FS()), nil
	}
	c, err := newKubeClient()
	if err != nil {
		return nil, err
	}
	list := &corev1.ConfigMapList{}
	if err := c.List(ctx, list, templateLibraryListOptions...); err != nil {
		return nil, fmt.Errorf("failed to list the template library: %w", err)
	}
	return templateLibraryPaths(list), nil
}

// listedTemplateNames returns the sorted template names of paths for
// `limavm templates`. Without all, it drops the versioned names. With all, it
// keeps them and drops the paths in aliases.
func listedTemplateNames(paths []string, aliases map[string]string, all bool) []string {
	var names []string
	for _, p := range paths {
		name, ok := templateName(p)
		if !ok {
			continue
		}
		if all {
			if _, isAlias := aliases[p]; isAlias {
				continue
			}
		} else if versionedTemplateName.MatchString(name) {
			continue
		}
		names = append(names, name)
	}
	slices.Sort(names)
	return slices.Compact(names)
}
