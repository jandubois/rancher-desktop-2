// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"
	"fmt"
	"os"
	"path"
	"runtime"
	"strings"

	cerrdefs "github.com/containerd/errdefs"

	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/util/retry"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	logf "sigs.k8s.io/controller-runtime/pkg/log"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
	"github.com/rancher-sandbox/rancher-desktop-daemon/pkg/guestexec"
)

// containerCreateStateCreated is the ContainerCreateRequest state that
// leaves the new container stopped.
const containerCreateStateCreated containersv1alpha1.ContainerCreateState = "created"

// Reasons for a ContainerCreateRequest's Settled condition.
const (
	containerCreateRequestSettledReasonCreated  = "ContainerCreated"
	containerCreateRequestSettledReasonErrored  = "Errored"
	containerCreateRequestSettledReasonCreating = "Creating"
)

// Reasons for a ContainerCreateRequest's Failed condition.
const (
	// containerCreateRequestFailedReasonSucceeded goes with Failed=False.
	containerCreateRequestFailedReasonSucceeded = "Succeeded"
	// containerCreateRequestFailedReasonCreateFailed means the engine
	// refused the create, or the pull or start that goes with it.
	containerCreateRequestFailedReasonCreateFailed = "CreateFailed"
	// containerCreateRequestFailedReasonInvalidArgument means the spec
	// holds a value that rdd or the engine rejects.
	containerCreateRequestFailedReasonInvalidArgument = "InvalidArgument"
	// containerCreateRequestFailedReasonInterrupted means rdd restarted
	// while the create was in flight. The container may exist, so rdd
	// doesn't try again.
	containerCreateRequestFailedReasonInterrupted = "Interrupted"
	// containerCreateRequestFailedReasonEngineNotRunning means the container
	// engine wasn't running when the request arrived.
	containerCreateRequestFailedReasonEngineNotRunning = "EngineNotRunning"
)

// reconcileContainerCreateRequest creates the container that a
// ContainerCreateRequest asks for. The create runs in a goroutine, which
// writes the outcome to the request's status.
func (r *EngineReconciler) reconcileContainerCreateRequest(ctx context.Context, req engineRequest) (ctrl.Result, error) {
	if req.Namespace == "" {
		req.Namespace = appv1alpha1.AppNamespace
	}
	var request containersv1alpha1.ContainerCreateRequest
	if err := r.Get(ctx, req.NamespacedName, &request); err != nil || request.UID != req.UID {
		if client.IgnoreNotFound(err) != nil {
			return ctrl.Result{}, err
		}
		// The request is gone. A goroutine still creating its container
		// finds that out when it writes the status.
		r.forgetContainerCreate(req.UID)
		return ctrl.Result{}, nil
	}

	settled := apimeta.FindStatusCondition(request.Status.Conditions, containersv1alpha1.ContainerCreateRequestConditionSettled)
	if settled != nil && settled.Status == metav1.ConditionTrue {
		return r.reconcileTerminalRequest(ctx, &request, settled.LastTransitionTime, func() {
			r.forgetContainerCreate(request.UID)
		})
	}

	r.containerCreateMu.Lock()
	_, inFlight := r.containerCreateInFlight[request.UID]
	r.containerCreateMu.Unlock()
	if inFlight {
		// The goroutine writes the outcome.
		return ctrl.Result{}, nil
	}

	if settled != nil && settled.Reason == containerCreateRequestSettledReasonCreating {
		// The request says Creating, but this rdd process didn't start the
		// create, so rdd must have restarted since the create began. The
		// container may exist, so fail instead of creating it again.
		err := r.settleContainerCreateRequest(ctx, &request, "", containerCreateRequestFailedReasonInterrupted,
			"rdd restarted while it was creating the container")
		return ctrl.Result{}, err
	}

	r.engineMu.Lock()
	e := r.engine
	r.engineMu.Unlock()
	if e == nil {
		err := r.settleContainerCreateRequest(ctx, &request, "", containerCreateRequestFailedReasonEngineNotRunning,
			"the container engine is not running")
		return ctrl.Result{}, err
	}

	var alreadySettled bool
	err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		var latest containersv1alpha1.ContainerCreateRequest
		if err := r.Get(ctx, client.ObjectKeyFromObject(&request), &latest); err != nil {
			return err
		}
		if apimeta.IsStatusConditionTrue(latest.Status.Conditions, containersv1alpha1.ContainerCreateRequestConditionSettled) {
			alreadySettled = true
			return nil
		}
		apimeta.SetStatusCondition(&latest.Status.Conditions, metav1.Condition{
			Type:               containersv1alpha1.ContainerCreateRequestConditionSettled,
			Status:             metav1.ConditionFalse,
			ObservedGeneration: latest.Generation,
			Reason:             containerCreateRequestSettledReasonCreating,
			Message:            fmt.Sprintf("creating a container from image %q", latest.Spec.Image),
		})
		return r.Status().Update(ctx, &latest)
	})
	if err != nil {
		return ctrl.Result{}, fmt.Errorf("failed to mark container create request as creating: %w", err)
	}
	if alreadySettled {
		return ctrl.Result{}, nil
	}

	r.containerCreateMu.Lock()
	r.containerCreateInFlight[request.UID] = struct{}{}
	r.containerCreateMu.Unlock()

	// The create can outlast this reconcile, so it runs under the
	// watcher's context.
	createCtx := r.watcherCtx
	go func() {
		id, err := r.createContainer(createCtx, e, &request.Spec)
		reason := containerCreateRequestFailedReasonSucceeded
		message := "container created"
		switch {
		case cerrdefs.IsInvalidArgument(err):
			reason = containerCreateRequestFailedReasonInvalidArgument
		case err != nil:
			reason = containerCreateRequestFailedReasonCreateFailed
		}
		if err != nil {
			message = err.Error()
		}
		if err := r.settleContainerCreateRequest(createCtx, &request, id, reason, message); err != nil {
			logf.FromContext(createCtx).Error(err, "failed to write the outcome of a container create request",
				"namespace", request.Namespace, "name", request.Name)
		}
	}()

	logf.FromContext(ctx).V(1).Info("Container create started",
		"containerCreateRequest", request.Name, "image", request.Spec.Image)
	return ctrl.Result{}, nil
}

// createContainer checks the spec's mounts, changes each mount source to the
// path where the App VM sees it, and hands the spec to the engine.
func (r *EngineReconciler) createContainer(ctx context.Context, e engine, spec *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
	var home string
	if runtime.GOOS != "windows" {
		var err error
		if home, err = os.UserHomeDir(); err != nil {
			return "", fmt.Errorf("failed to find the home directory: %w", err)
		}
	}
	mounts, err := guestMounts(spec.Mounts, runtime.GOOS == "windows", home)
	if err != nil {
		return "", err
	}
	guestSpec := spec.DeepCopy()
	guestSpec.Mounts = mounts
	return e.createContainer(ctx, guestSpec)
}

// guestMounts checks mounts and returns them with each source as the App VM
// sees it. On Windows, the VM finds drive C: at /mnt/c. On macOS and Linux,
// the VM mounts only the home directory, at the same path, so a source
// outside it would bind a directory of the VM's own. It rejects a path that
// contains `,` or `:` on either engine, because nerdctl's --mount parser
// splits on those characters. Errors wrap [cerrdefs.ErrInvalidArgument].
func guestMounts(mounts []containersv1alpha1.ContainerMount, windows bool, home string) ([]containersv1alpha1.ContainerMount, error) {
	var result []containersv1alpha1.ContainerMount
	for _, m := range mounts {
		source := m.Source
		if windows {
			if !isWindowsDrivePath(source) {
				return nil, fmt.Errorf("%w: mount source %q is not an absolute path with a drive letter",
					cerrdefs.ErrInvalidArgument, source)
			}
			var err error
			if source, err = guestexec.TranslateHostPath(source); err != nil {
				return nil, fmt.Errorf("%w: mount source %q: %w", cerrdefs.ErrInvalidArgument, m.Source, err)
			}
		} else {
			if !path.IsAbs(source) {
				return nil, fmt.Errorf("%w: mount source %q is not an absolute path", cerrdefs.ErrInvalidArgument, source)
			}
			source = path.Clean(source)
			cleanHome := path.Clean(home)
			if source != cleanHome && !strings.HasPrefix(source, strings.TrimSuffix(cleanHome, "/")+"/") {
				return nil, fmt.Errorf("%w: mount source %q is outside the home directory %q",
					cerrdefs.ErrInvalidArgument, source, cleanHome)
			}
		}
		if !path.IsAbs(m.Target) {
			return nil, fmt.Errorf("%w: mount target %q is not an absolute path", cerrdefs.ErrInvalidArgument, m.Target)
		}
		for _, p := range []string{source, m.Target} {
			if strings.ContainsAny(p, ",:") {
				return nil, fmt.Errorf("%w: mount path %q contains `,` or `:`", cerrdefs.ErrInvalidArgument, p)
			}
		}
		result = append(result, containersv1alpha1.ContainerMount{Source: source, Target: m.Target, ReadOnly: m.ReadOnly})
	}
	return result, nil
}

// isWindowsDrivePath reports whether p is an absolute path on a drive,
// such as `C:\Users`.
func isWindowsDrivePath(p string) bool {
	return len(p) >= 3 && isDriveLetter(p[0]) && p[1] == ':' && (p[2] == '\\' || p[2] == '/')
}

// isDriveLetter reports whether c can name a Windows drive.
func isDriveLetter(c byte) bool {
	return ('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z')
}

// settleContainerCreateRequest writes the outcome of a ContainerCreateRequest
// to its status. It sets the Settled and Failed conditions, and sets
// status.name when the container exists. It reads the request first, and
// leaves it alone when it is already settled or when it was deleted and
// created again, so that a stale copy can't overwrite another outcome.
func (r *EngineReconciler) settleContainerCreateRequest(
	ctx context.Context,
	request *containersv1alpha1.ContainerCreateRequest,
	id, failedReason, message string,
) error {
	settledReason := containerCreateRequestSettledReasonErrored
	failedStatus := metav1.ConditionTrue
	if failedReason == containerCreateRequestFailedReasonSucceeded {
		settledReason = containerCreateRequestSettledReasonCreated
		failedStatus = metav1.ConditionFalse
	}
	return retry.RetryOnConflict(retry.DefaultRetry, func() error {
		var latest containersv1alpha1.ContainerCreateRequest
		if err := r.Get(ctx, client.ObjectKeyFromObject(request), &latest); err != nil {
			return client.IgnoreNotFound(err)
		}
		if latest.UID != request.UID ||
			apimeta.IsStatusConditionTrue(latest.Status.Conditions, containersv1alpha1.ContainerCreateRequestConditionSettled) {
			return nil
		}
		if id != "" {
			latest.Status.Name = id
		}
		apimeta.SetStatusCondition(&latest.Status.Conditions, metav1.Condition{
			Type:               containersv1alpha1.ContainerCreateRequestConditionSettled,
			Status:             metav1.ConditionTrue,
			ObservedGeneration: latest.Generation,
			Reason:             settledReason,
			Message:            message,
		})
		apimeta.SetStatusCondition(&latest.Status.Conditions, metav1.Condition{
			Type:               containersv1alpha1.ContainerCreateRequestConditionFailed,
			Status:             failedStatus,
			ObservedGeneration: latest.Generation,
			Reason:             failedReason,
			Message:            message,
		})
		return r.Status().Update(ctx, &latest)
	})
}

// forgetContainerCreate removes a request from the in-flight set.
func (r *EngineReconciler) forgetContainerCreate(uid types.UID) {
	r.containerCreateMu.Lock()
	delete(r.containerCreateInFlight, uid)
	r.containerCreateMu.Unlock()
}
