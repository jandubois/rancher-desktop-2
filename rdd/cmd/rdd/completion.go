// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"fmt"
	"os"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	cliflag "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/cli/flag"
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

// completeEnumFlags offers the allowed values of every [cliflag.EnumValue]
// flag of cmd and of every command below it.
func completeEnumFlags(cmd *cobra.Command) {
	cmd.LocalFlags().VisitAll(func(flag *pflag.Flag) {
		if enum, ok := flag.Value.(*cliflag.EnumValue); ok {
			completeFlag(cmd, flag.Name, completeFixed(enum.Allowed()...))
		}
	})
	for _, child := range cmd.Commands() {
		completeEnumFlags(child)
	}
}

// addInstanceFlagForCompletion declares --instance on the root command cmd. main
// strips the flag from os.Args before Cobra sees it (see [instance.ParseFlag]),
// so a regular run never needs it. But Cobra can offer values only for flags
// that it knows, and ParseFlag keeps the flag when it or its value is the word
// being completed. ParseFlag accepts the flag only as the first word, so
// --instance is a local flag of the root command. Cobra offers such a flag only
// before a subcommand.
func addInstanceFlagForCompletion(cmd *cobra.Command) {
	cmd.Flags().String("instance", "", "Instance to use")
	completeFlag(cmd, "instance", func(*cobra.Command, []string, string) ([]string, cobra.ShellCompDirective) {
		// A missing data directory just means there is nothing to offer.
		names, _ := instance.List()
		return names, cobra.ShellCompDirectiveNoFileComp
	})
}

// runDelegatedCompletion answers a completion request for `ctl`, `kubectl`,
// `yq`, `nerdctl` or `run` with the wrapped tool's own completion, and reports
// whether it did. These commands take their flags and arguments from the tool,
// so Cobra would complete them as file names, and would add rdd's own global
// flags to the tool's. kubectl, yq and nerdctl are Cobra programs too, so they
// answer the request in the same format as rdd itself. run completes the
// command name, and passes the request on only if the command is one of
// completionTools. ctl answers a request for the flags or arguments of its own
// wait-condition subcommand from that subcommand alone, since wait-condition
// doesn't take kubectl's flags.
func runDelegatedCompletion() bool {
	if !instance.IsCompleting(os.Args) || len(os.Args) < 3 {
		return false
	}
	tool, request := os.Args[2], os.Args[1]
	switch tool {
	case "ctl":
		// Like ctlAction, only the first word after ctl selects wait-condition.
		if len(os.Args) > 4 && os.Args[3] == "wait-condition" {
			completeWaitConditionAlone(request, os.Args[4:])
			break
		}
		os.Args = append([]string{"kubectl", request}, os.Args[3:]...)
		// Without a running control plane, kubectl still completes
		// subcommands and flags. Pointing it at the instance's config
		// keeps it from asking whatever listens on localhost:8080.
		_ = os.Setenv("KUBECONFIG", instance.Config())
		// ctl has this subcommand of its own (see ctlAction), but only as
		// the first word after ctl. So kubectl offers it only while that
		// first word is the one being completed.
		if len(os.Args) == 3 {
			runEmbeddedKubectl(newWaitConditionCompletionCommand())
		} else {
			runEmbeddedKubectl()
		}
	case "kubectl":
		os.Args = append([]string{"kubectl", request}, os.Args[3:]...)
		runEmbeddedKubectl()
	case "yq":
		os.Args = append([]string{"yq", request}, os.Args[3:]...)
		runYQ()
	case "nerdctl":
		completeNerdctl(request, os.Args[3:])
	case "run":
		completeRun(request, os.Args[3:])
	default:
		return false
	}
	return true
}

// printCompletions writes completions and directive to stdout the way that
// Cobra's __complete command answers a shell, one completion a line and then
// the directive.
func printCompletions(completions []string, directive cobra.ShellCompDirective) {
	for _, completion := range completions {
		fmt.Fprintln(os.Stdout, completion)
	}
	fmt.Fprintf(os.Stdout, ":%d\n", directive)
}
