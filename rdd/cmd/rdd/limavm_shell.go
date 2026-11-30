// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors
// SPDX-FileCopyrightText: The Lima Authors

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"al.essio.dev/pkg/shellescape"
	"github.com/lima-vm/lima/v2/pkg/limatype"
	"github.com/mattn/go-isatty"
	"github.com/sirupsen/logrus"
	"github.com/spf13/cobra"

	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	watchtools "k8s.io/client-go/tools/watch"
	"sigs.k8s.io/controller-runtime/pkg/client"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	cliexit "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/cli/exit"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/guestexec"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/instance"
)

func newLimaVMShellCommand() *cobra.Command {
	shellCmd := &cobra.Command{
		Use:   "shell INSTANCE [COMMAND...]",
		Short: "Execute shell in Lima VM",
		Long: `Open an interactive shell or execute a command in a Lima VM instance.

Start the VM if it is stopped, then wait until it is ready for ssh before
running the command. This does not start the App's VM; use "rdd start" for
that. With --wait=false, run the command right away, even if the VM is still
booting or never becomes ready.`,
		Args:              cobra.MinimumNArgs(1),
		RunE:              limaVMShellAction,
		ValidArgsFunction: completeLimaVMNames,
	}

	shellCmd.Flags().SetInterspersed(false)
	shellCmd.Flags().String("shell", "", "Shell interpreter, e.g. /bin/bash")
	shellCmd.Flags().String("workdir", "", "Working directory")
	shellCmd.Flags().Bool("wait", true, "Wait until the VM is ready for ssh before running the command")
	shellCmd.Flags().Duration("timeout", limaLongWaitTimeout, "Timeout for --wait; ignored if --wait=false (0 means wait indefinitely)")

	return shellCmd
}

func limaVMShellAction(cmd *cobra.Command, args []string) error {
	logrus.SetLevel(logrus.InfoLevel)
	shell, err := cmd.Flags().GetString("shell")
	if err != nil {
		return err
	}
	workDir, err := cmd.Flags().GetString("workdir")
	if err != nil {
		return err
	}
	wait, err := cmd.Flags().GetBool("wait")
	if err != nil {
		return err
	}
	timeout, err := cmd.Flags().GetDuration("timeout")
	if err != nil {
		return err
	}
	if err := limaVMStartForShell(cmd.Context(), args[0], wait, timeout); err != nil {
		return err
	}
	return limaVMGuestExec(cmd.Context(), args[0], shell, workDir, args[1:])
}

// sshProbeInterval is the pause between ssh probes while a VM boots.
const sshProbeInterval = time.Second

// limaVMStartForShell starts the named VM unless its spec.running is already
// true, and refuses to start the App's VM. With wait set, it then waits until
// the VM is ready for ssh, and one timeout covers both steps.
//
// It probes with limaVMProbeSSH instead of retrying the caller's command. ssh
// exits 255 when it cannot connect, but also when the remote command exits
// 255, so a retry could run the command twice. A retry also could not replay
// the stdin that the first attempt consumed.
func limaVMStartForShell(ctx context.Context, name string, wait bool, timeout time.Duration) error {
	c, err := getKubeClient(ctx)
	if err != nil {
		return err
	}
	limaVM, err := findLimaVM(ctx, c, name)
	if err != nil {
		return err
	}

	waitCtx := ctx
	if wait {
		var cancel context.CancelFunc
		waitCtx, cancel = watchtools.ContextWithOptionalTimeout(ctx, timeout)
		defer cancel()
	}

	// Start the VM only if spec.running is false, then wait for ssh, not for
	// the Running condition. That condition turns true only after
	// provisioning finishes, but the VM is ready for ssh before that.
	if !limaVM.Spec.Running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
		}
		// limaVMSetRunningAction returns its lookup and patch errors
		// unclassified. Classify them here, so that a deadline that expires
		// during either one exits with code 4.
		if err := limaVMSetRunningAction(waitCtx, name, true, false, 0); err != nil {
			return cliexit.Classify(err)
		}
	}
	if !wait {
		return nil
	}

	var lastErr error
	for first := true; ; first = false {
		if lastErr = limaVMProbeSSH(waitCtx, c, name); lastErr == nil {
			return nil
		}
		// Report the first failure, so that a long wait does not look like a
		// hang. Later attempts usually fail the same way.
		if first {
			logrus.Infof("Waiting for ssh to LimaVM %q: %v", name, lastErr)
		} else {
			logrus.Debugf("ssh to %q is not ready: %v", name, lastErr)
		}
		select {
		case <-waitCtx.Done():
			return cliexit.Classify(fmt.Errorf("failed waiting for ssh to LimaVM %q: %w (last attempt: %w)", name, waitCtx.Err(), lastErr))
		case <-time.After(sshProbeInterval):
		}
	}
}

// limaVMProbeSSH checks that the VM is ready for an ssh session, and returns
// why it is not.
func limaVMProbeSSH(ctx context.Context, c client.Client, name string) error {
	// A pending restart or an Unknown Running condition means that the
	// controller is about to stop or start the VM. For a restart, it lets a
	// boot in progress finish first, so ssh can already work on a VM that is
	// about to stop.
	limaVM, err := findLimaVM(ctx, c, name)
	if err != nil {
		return err
	}
	if _, ok := limaVM.Annotations[limav1alpha1.AnnotationRestartRequested]; ok || limaVM.Status.RestartNeeded {
		return errors.New("a restart is pending")
	}
	if apimeta.IsStatusConditionPresentAndEqual(limaVM.Status.Conditions, "Running", metav1.ConditionUnknown) {
		return errors.New("its Running condition is Unknown")
	}

	inst, err := limaVMInspect(ctx, name)
	if err != nil {
		return err
	}
	// sshd accepts logins while Lima's boot scripts still run. One of those
	// scripts ends the user's sessions when it changes /etc/environment, as
	// it does on a first boot. Lima writes /run/lima-ssh-ready after that
	// step, and its host agent waits for the file too. Plain instances and
	// non-Linux guests skip the step. If the step fails, the file never
	// appears, and only --wait=false reaches the VM.
	//
	// A Linux boot script creates /run/lima-reboot-required before it reboots
	// the guest, as on the first boot of an Alpine cloud image. The Lima
	// scripts that create the file run before the step above, so it already
	// exists when /run/lima-ssh-ready appears.
	script := "true"
	if *inst.Config.OS == limatype.LINUX {
		script = `test ! -e /run/lima-reboot-required || { echo "the guest is about to reboot"; exit 1; }`
		if !*inst.Config.Plain {
			script = `test -s /run/lima-ssh-ready || { echo "/run/lima-ssh-ready does not exist yet"; exit 1; }; ` + script
		}
	}
	// Lima's host agent starts the instance's shared ssh connection only after
	// the boot script that ends the user's sessions, because ending them would
	// also close that connection. The probe can run before that script, so it
	// must not start the shared connection itself.
	sshCmd, err := guestexec.Command(ctx, inst, script, guestexec.Options{NoControlMaster: true})
	if err != nil {
		return err
	}
	if out, err := sshCmd.CombinedOutput(); err != nil {
		if msg := strings.TrimSpace(string(out)); msg != "" {
			return fmt.Errorf("%w: %s", err, msg)
		}
		return err
	}
	return nil
}

// limaVMInspect loads the running Lima instance from the store, setting
// LIMA_HOME for the Lima library first.
func limaVMInspect(ctx context.Context, name string) (*limatype.Instance, error) {
	if err := os.Setenv("LIMA_HOME", instance.LimaHome()); err != nil {
		return nil, fmt.Errorf("failed to set LIMA_HOME: %w", err)
	}
	return guestexec.Inspect(ctx, name)
}

// limaVMGuestExec runs command in a Lima VM over ssh, or an interactive shell
// when command is empty. It connects the caller's stdio and returns the remote
// exit code.
func limaVMGuestExec(ctx context.Context, instanceName, shell, workDir string, command []string) error {
	// Validate the VM exists in the API server
	c, err := getKubeClient(ctx)
	if err != nil {
		return err
	}
	_, err = findLimaVM(ctx, c, instanceName)
	if err != nil {
		return err
	}

	var opts guestexec.Options
	opts.TTY = isatty.IsTerminal(os.Stdout.Fd()) || isatty.IsCygwinTerminal(os.Stdout.Fd())
	if _, present := os.LookupEnv("COLORTERM"); present {
		opts.SendEnv = []string{"COLORTERM"}
	}

	sshCmd, err := limaVMGuestCommand(ctx, instanceName, shell, workDir, command, opts)
	if err != nil {
		return err
	}
	sshCmd.Stdin = os.Stdin
	sshCmd.Stdout = os.Stdout
	sshCmd.Stderr = os.Stderr

	logrus.Debugf("executing ssh: %+v", sshCmd.Args)

	err = sshCmd.Run()
	// ssh exits with the remote command's exit code, or 255 when ssh itself
	// fails.
	if exitErr := cliexit.ChildExit(err); exitErr != nil {
		return exitErr
	}
	return err
}

// limaVMGuestCommand returns the ssh command that runs command in the Lima VM
// instanceName, or an interactive shell when command is empty. It doesn't
// check that the VM exists in the API server, and leaves stdio for the caller
// to connect.
func limaVMGuestCommand(ctx context.Context, instanceName, shell, workDir string, command []string, opts guestexec.Options) (*exec.Cmd, error) {
	// Get the Lima instance from the store
	inst, err := limaVMInspect(ctx, instanceName)
	if err != nil {
		return nil, err
	}

	// Build working directory change command
	var changeDirCmd string
	if workDir != "" {
		changeDirCmd = fmt.Sprintf("cd %s || exit 1", shellescape.Quote(workDir))
	} else if len(inst.Config.Mounts) > 0 || runtime.GOOS == "windows" {
		// The WSL2 guest sees every host drive under /mnt, whatever the
		// template's mounts say.
		hostCurrentDir, err := os.Getwd()
		if err == nil {
			hostCurrentDir, err = guestDir(hostCurrentDir)
		}
		if err == nil {
			changeDirCmd = fmt.Sprintf("cd %s", shellescape.Quote(hostCurrentDir))
		} else {
			changeDirCmd = "false"
			logrus.WithError(err).Warn("failed to get the current directory")
		}
		hostHomeDir, err := os.UserHomeDir()
		if err == nil {
			hostHomeDir, err = guestDir(hostHomeDir)
		}
		if err == nil {
			changeDirCmd = fmt.Sprintf("%s || cd %s", changeDirCmd, shellescape.Quote(hostHomeDir))
		} else {
			logrus.WithError(err).Warn("failed to get the home directory")
		}
	} else {
		logrus.Debug("the host home does not seem mounted, so the guest shell will have a different cwd")
	}

	if changeDirCmd == "" {
		changeDirCmd = "false"
	}
	logrus.Debugf("changeDirCmd=%q", changeDirCmd)

	// Determine shell
	if shell == "" {
		shell = `"$SHELL"`
	} else {
		shell = shellescape.Quote(shell)
	}

	// Build script
	script := fmt.Sprintf("%s ; exec %s --login", changeDirCmd, shell)
	if len(command) > 0 {
		quotedArgs := make([]string, len(command))
		for i, arg := range command {
			quotedArgs[i] = shellescape.Quote(arg)
		}
		script += fmt.Sprintf(" -c %s", shellescape.Quote(strings.Join(quotedArgs, " ")))
	}

	return guestexec.Command(ctx, inst, script, opts)
}

// guestDir returns the path at which the guest sees the host directory dir.
// Only the WSL2 guest on Windows needs a translation.
func guestDir(dir string) (string, error) {
	if runtime.GOOS != "windows" {
		return dir, nil
	}
	return guestexec.TranslateHostPath(dir)
}
