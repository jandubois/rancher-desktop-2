// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package main

import (
	"context"
	"errors"
	"fmt"
	"runtime"

	"github.com/spf13/cobra"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/nerdctlstub"
	service "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/service/cmd"
)

func newNerdctlCommand() *cobra.Command {
	return &cobra.Command{
		Use:   "nerdctl",
		Short: "Run nerdctl inside the Rancher Desktop VM",
		Long: `Run nerdctl inside the Rancher Desktop VM.

All arguments pass through to nerdctl. On Windows, rdd rewrites host paths
to the /mnt/<drive> locations where the guest mounts them. It rewrites them
in options such as -v, --mount, and --env-file, in the host paths of
nerdctl cp and compose cp, and in the build context and path options of
nerdctl build. In all of these, rdd resolves a host path such as
/mnt/c/data under the working directory's root. With the working
directory on C:, -v /mnt/c/data:/data mounts C:\mnt\c\data. Write a host
path anywhere else, such as in --security-opt seccomp=PATH, as
/mnt/<drive>/... yourself. In nerdctl cp and compose cp, a one-letter
container ID prefix or compose service name looks like a drive, so start
the host path with a drive and a backslash or with a dot, as in
C:\src or .\src. Rancher Desktop must already be running with the
containerd engine; "rdd run nerdctl" starts it first.`,
		Args: cobra.ArbitraryArgs,
		// A nerdctl link turns "nerdctl --help" into "rdd nerdctl --help", so
		// --help must reach the guest nerdctl. "rdd help nerdctl" shows the Long text.
		DisableFlagParsing: true,
		RunE:               nerdctlAction,
	}
}

var errNerdctlNoApp = errors.New(`the App does not exist; create it with "rdd set running=true containerEngine.name=containerd"`)

func nerdctlAction(cmd *cobra.Command, args []string) error {
	if len(args) > 0 && (args[0] == cobra.ShellCompRequestCmd || args[0] == cobra.ShellCompNoDescRequestCmd) {
		// A nerdctl link turns "nerdctl __complete ..." into
		// "rdd nerdctl __complete ...", which arrives here.
		completeNerdctl(args[0], args[1:])
		return nil
	}
	if len(args) > 0 && args[0] == "completion" {
		return printNerdctlCompletionScript(cmd, args)
	}
	ctx := cmd.Context()
	if err := checkNerdctlApp(ctx); err != nil {
		return err
	}
	guestArgs := args
	if runtime.GOOS == "windows" {
		parsed, err := nerdctlstub.TranslateCommandLine(args)
		if err != nil {
			return err
		}
		guestArgs = parsed
	}
	return limaVMGuestExec(ctx, appv1alpha1.AppLimaVMName, "", "", guestNerdctlCommand(guestArgs))
}

// printNerdctlCompletionScript prints the completion script for nerdctl, as
// "nerdctl completion SHELL" would. A shell startup file loads this script at
// every start, when the VM may be stopped or run the moby engine, so rdd
// prints it itself instead of asking the guest nerdctl. Cobra generates the
// same script for any program named nerdctl, and on each TAB, the script runs
// "nerdctl __complete ...", which completeNerdctl answers from the guest.
func printNerdctlCompletionScript(cmd *cobra.Command, args []string) error {
	root := &cobra.Command{Use: "nerdctl"}
	root.SetArgs(args)
	root.SetOut(cmd.OutOrStdout())
	root.SetErr(cmd.ErrOrStderr())
	return root.Execute()
}

// checkNerdctlApp returns why nerdctl cannot run in the App's VM, or nil. It
// never starts anything.
func checkNerdctlApp(ctx context.Context) error {
	// A missing control plane means a fresh instance, which doesn't have an
	// App either.
	if !service.Exists() {
		return errNerdctlNoApp
	}
	if !service.Running() {
		return errors.New(`the control plane is not running; run "rdd start" and try again`)
	}
	c, _, err := newAppKubeClient()
	if err != nil {
		return err
	}
	var app appv1alpha1.App
	if err := c.Get(ctx, client.ObjectKey{Name: "app"}, &app); err != nil {
		if apierrors.IsNotFound(err) {
			return errNerdctlNoApp
		}
		return fmt.Errorf("failed to get App: %w", err)
	}
	return nerdctlAppError(&app)
}

// guestNerdctlCommand returns the guest command line that runs nerdctl with args.
func guestNerdctlCommand(args []string) []string {
	// nerdctl must run as root in the guest. Non-root nerdctl insists on
	// rootless mode even when given an explicit --address.
	// TODO: drop --address once containerd listens on its default socket (#1040).
	return append([]string{"sudo", "nerdctl", "--address", appv1alpha1.GuestContainerdSocket}, args...)
}

// nerdctlAppError returns why nerdctl cannot run against the App, or nil.
// nerdctl needs the containerd engine with ContainerEngineReady True at the
// App's current generation.
func nerdctlAppError(app *appv1alpha1.App) error {
	if engine := app.Spec.ContainerEngine.Name; engine != "containerd" {
		return fmt.Errorf(`nerdctl needs the containerd engine, but the App uses %q; switch with "rdd set containerEngine.name=containerd"`, engine)
	}
	cond := apimeta.FindStatusCondition(app.Status.Conditions, appv1alpha1.AppConditionContainerEngineReady)
	if cond == nil || cond.Status != metav1.ConditionTrue || cond.ObservedGeneration < app.Generation {
		return errors.New(`the containerd engine is not ready; run "rdd start" and try again`)
	}
	return nil
}
