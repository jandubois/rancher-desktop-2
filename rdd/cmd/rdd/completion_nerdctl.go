// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"os"

	"github.com/spf13/cobra"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/guestexec"
)

// completeNerdctl answers the completion request for nerdctl with the guest
// nerdctl's own completion, which prints the completions and the directive
// itself. When nerdctl cannot run or doesn't answer in time, it offers an
// empty list, and keeps the shell from falling back to file names.
func completeNerdctl(request string, args []string) {
	if answer, err := guestNerdctlCompletion(request, args); err == nil {
		_, _ = os.Stdout.Write(answer)
		return
	}
	printCompletions(nil, cobra.ShellCompDirectiveNoFileComp)
}

// guestNerdctlCompletion returns the guest nerdctl's answer to the completion
// request. It never starts anything.
func guestNerdctlCompletion(request string, args []string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), completionListTimeout)
	defer cancel()
	if err := checkNerdctlApp(ctx); err != nil {
		return nil, err
	}
	// The shell completes host paths itself, so rdd passes the words on
	// without translating Windows paths.
	command := guestNerdctlCommand(append([]string{request}, args...))
	// Stdin stays unset. During completion the terminal is stdin, and ssh
	// would read the keys that the user types while it runs.
	sshCmd, err := limaVMGuestCommand(ctx, appv1alpha1.AppLimaVMName, "", "", command, guestexec.Options{})
	if err != nil {
		return nil, err
	}
	sshCmd.Stderr = os.Stderr
	return sshCmd.Output()
}
