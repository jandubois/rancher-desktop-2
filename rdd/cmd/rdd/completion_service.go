// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"slices"
	"strings"

	"github.com/spf13/cobra"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/base"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/controllers/builtin/namespace"
)

// completeControllers completes the element after the last comma in the
// comma-separated list of --controllers. It offers "*" and the names of the
// controllers and API groups, each with a "-" prefix when the element starts
// with one, and leaves out the names already in the list.
func completeControllers(_ *cobra.Command, _ []string, toComplete string) ([]string, cobra.ShellCompDirective) {
	prefix, element := "", toComplete
	if i := strings.LastIndex(toComplete, ","); i >= 0 {
		prefix, element = toComplete[:i+1], toComplete[i+1:]
	}
	var listed []string
	for part := range strings.SplitSeq(prefix, ",") {
		listed = append(listed, strings.TrimPrefix(strings.TrimSpace(part), "-"))
	}
	names := []string{"*"}
	for _, controller := range base.GetAllControllers() {
		group := controller.GetAPIGroup()
		// The control plane always runs the builtin controllers, whatever
		// the list selects.
		if group == namespace.APIGroup {
			continue
		}
		names = append(names, controller.GetName())
		if group != "" {
			names = append(names, group)
		}
	}
	slices.Sort(names)
	exclusion := ""
	if strings.HasPrefix(element, "-") {
		exclusion = "-"
	}
	var completions []string
	for _, name := range slices.Compact(names) {
		if !slices.Contains(listed, name) {
			completions = append(completions, prefix+exclusion+name)
		}
	}
	// A comma may follow directly.
	return completions, cobra.ShellCompDirectiveNoSpace | cobra.ShellCompDirectiveNoFileComp
}
