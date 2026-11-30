// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"fmt"

	"github.com/spf13/cobra"

	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
)

// completeFlag registers the completions for a flag. It panics when the flag
// does not exist, since that is a mistake in the command's definition.
func completeFlag(cmd *cobra.Command, name string, completions cobra.CompletionFunc) {
	if err := cmd.RegisterFlagCompletionFunc(name, completions); err != nil {
		panic(fmt.Sprintf("registering completions for --%s: %v", name, err))
	}
}

// completeFixed returns a completion function that offers the same values at
// every use and never falls back to file names.
func completeFixed(values ...string) cobra.CompletionFunc {
	return cobra.FixedCompletions(values, cobra.ShellCompDirectiveNoFileComp)
}

// addInstanceFlagForCompletion declares --instance on cmd. main strips the flag
// from os.Args before Cobra sees it (see [instance.ParseFlag]), so a regular
// run never needs it. But Cobra can offer values only for flags it knows, and
// ParseFlag keeps the flag when it is the word being completed.
func addInstanceFlagForCompletion(cmd *cobra.Command) {
	cmd.PersistentFlags().String("instance", "", "Instance to use")
	completeFlag(cmd, "instance", func(*cobra.Command, []string, string) ([]string, cobra.ShellCompDirective) {
		// A missing data directory just means there is nothing to offer.
		names, _ := instance.List()
		return names, cobra.ShellCompDirectiveNoFileComp
	})
}
