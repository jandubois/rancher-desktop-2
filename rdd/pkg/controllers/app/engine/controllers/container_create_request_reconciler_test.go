// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

package controllers

import (
	"context"
	"errors"
	"testing"
	"time"

	cerrdefs "github.com/containerd/errdefs"
	"gotest.tools/v3/assert"
	"gotest.tools/v3/poll"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	containersv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/containers/v1alpha1"
)

func newContainerCreateRequest(conditions ...metav1.Condition) *containersv1alpha1.ContainerCreateRequest {
	return &containersv1alpha1.ContainerCreateRequest{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "create-request",
			Namespace: appv1alpha1.AppNamespace,
			UID:       types.UID("create-request-uid"),
		},
		Spec: containersv1alpha1.ContainerCreateRequestSpec{
			Image: "busybox",
			State: "running",
		},
		Status: containersv1alpha1.ContainerCreateRequestStatus{Conditions: conditions},
	}
}

func newContainerCreateReconciler(t *testing.T, e engine, request *containersv1alpha1.ContainerCreateRequest) *EngineReconciler {
	t.Helper()
	r := &EngineReconciler{
		Client:                  newEngineImagePullReconcilerTestClient(t, request),
		containerCreateInFlight: map[types.UID]struct{}{},
		watcherCtx:              t.Context(),
	}
	if e != nil {
		r.engine = e
	}
	return r
}

func reconcileContainerCreate(t *testing.T, r *EngineReconciler, request *containersv1alpha1.ContainerCreateRequest) ctrl.Result {
	t.Helper()
	result, err := r.Reconcile(t.Context(), engineRequest{
		Kind:           containersv1alpha1.ContainerCreateRequestKind,
		NamespacedName: client.ObjectKeyFromObject(request),
		UID:            request.UID,
	})
	assert.NilError(t, err)
	return result
}

// waitForContainerCreateSettled waits until the create goroutine settles the
// request, and returns the request.
func waitForContainerCreateSettled(t *testing.T, r *EngineReconciler, request *containersv1alpha1.ContainerCreateRequest) *containersv1alpha1.ContainerCreateRequest {
	t.Helper()
	var latest containersv1alpha1.ContainerCreateRequest
	poll.WaitOn(t, func(poll.LogT) poll.Result {
		assert.NilError(t, r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest))
		if apimeta.IsStatusConditionTrue(latest.Status.Conditions, containersv1alpha1.ContainerCreateRequestConditionSettled) {
			return poll.Success()
		}
		return poll.Continue("request not settled: %+v", latest.Status)
	}, poll.WithDelay(10*time.Millisecond))
	return &latest
}

func assertContainerCreateCondition(t *testing.T, request *containersv1alpha1.ContainerCreateRequest, conditionType string, status metav1.ConditionStatus, reason string) {
	t.Helper()
	condition := apimeta.FindStatusCondition(request.Status.Conditions, conditionType)
	assert.Assert(t, condition != nil, "no %s condition", conditionType)
	assert.Equal(t, condition.Status, status)
	assert.Equal(t, condition.Reason, reason)
}

func TestContainerCreateRequestSucceeds(t *testing.T) {
	request := newContainerCreateRequest()
	var gotSpec *containersv1alpha1.ContainerCreateRequestSpec
	e := &testEngine{createContainerHook: func(_ context.Context, spec *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
		gotSpec = spec
		return "container-id", nil
	}}
	r := newContainerCreateReconciler(t, e, request)

	reconcileContainerCreate(t, r, request)
	settled := waitForContainerCreateSettled(t, r, request)

	assert.Equal(t, gotSpec.Image, "busybox")
	assert.Equal(t, settled.Status.Name, "container-id")
	assertContainerCreateCondition(t, settled, containersv1alpha1.ContainerCreateRequestConditionSettled, metav1.ConditionTrue, "ContainerCreated")
	assertContainerCreateCondition(t, settled, containersv1alpha1.ContainerCreateRequestConditionFailed, metav1.ConditionFalse, "Succeeded")
}

func TestContainerCreateRequestRecordsEngineFailure(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantReason string
	}{
		{"create failed", errors.New("start failed"), "CreateFailed"},
		{"invalid argument", cerrdefs.ErrInvalidArgument, "InvalidArgument"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			request := newContainerCreateRequest()
			e := &testEngine{createContainerHook: func(context.Context, *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
				// An ID with an error means the container exists but didn't start.
				return "container-id", tc.err
			}}
			r := newContainerCreateReconciler(t, e, request)

			reconcileContainerCreate(t, r, request)
			settled := waitForContainerCreateSettled(t, r, request)

			assert.Equal(t, settled.Status.Name, "container-id")
			assertContainerCreateCondition(t, settled, containersv1alpha1.ContainerCreateRequestConditionSettled, metav1.ConditionTrue, "Errored")
			assertContainerCreateCondition(t, settled, containersv1alpha1.ContainerCreateRequestConditionFailed, metav1.ConditionTrue, tc.wantReason)
		})
	}
}

func TestContainerCreateRequestRejectsRelativeMountSource(t *testing.T) {
	request := newContainerCreateRequest()
	request.Spec.Mounts = []containersv1alpha1.ContainerMount{{Source: "data", Target: "/data"}}
	var called bool
	e := &testEngine{createContainerHook: func(context.Context, *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
		called = true
		return "container-id", nil
	}}
	r := newContainerCreateReconciler(t, e, request)

	reconcileContainerCreate(t, r, request)
	settled := waitForContainerCreateSettled(t, r, request)

	assert.Assert(t, !called)
	assert.Equal(t, settled.Status.Name, "")
	assertContainerCreateCondition(t, settled, containersv1alpha1.ContainerCreateRequestConditionFailed, metav1.ConditionTrue, "InvalidArgument")
}

func TestContainerCreateRequestFailsWithoutEngine(t *testing.T) {
	request := newContainerCreateRequest()
	r := newContainerCreateReconciler(t, nil, request)

	reconcileContainerCreate(t, r, request)

	var latest containersv1alpha1.ContainerCreateRequest
	assert.NilError(t, r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest))
	assertContainerCreateCondition(t, &latest, containersv1alpha1.ContainerCreateRequestConditionSettled, metav1.ConditionTrue, "Errored")
	assertContainerCreateCondition(t, &latest, containersv1alpha1.ContainerCreateRequestConditionFailed, metav1.ConditionTrue, "EngineNotRunning")
}

func TestContainerCreateRequestInFlightWaits(t *testing.T) {
	creating := metav1.Condition{
		Type:   containersv1alpha1.ContainerCreateRequestConditionSettled,
		Status: metav1.ConditionFalse,
		Reason: "Creating",
	}
	request := newContainerCreateRequest(creating)
	var called bool
	e := &testEngine{createContainerHook: func(context.Context, *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
		called = true
		return "container-id", nil
	}}
	r := newContainerCreateReconciler(t, e, request)
	r.containerCreateInFlight[request.UID] = struct{}{}

	result := reconcileContainerCreate(t, r, request)

	assert.Equal(t, result, ctrl.Result{})
	assert.Assert(t, !called)
	var latest containersv1alpha1.ContainerCreateRequest
	assert.NilError(t, r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest))
	assertContainerCreateCondition(t, &latest, containersv1alpha1.ContainerCreateRequestConditionSettled, metav1.ConditionFalse, "Creating")
}

func TestContainerCreateRequestInterruptedAfterRestart(t *testing.T) {
	creating := metav1.Condition{
		Type:   containersv1alpha1.ContainerCreateRequestConditionSettled,
		Status: metav1.ConditionFalse,
		Reason: "Creating",
	}
	request := newContainerCreateRequest(creating)
	var called bool
	e := &testEngine{createContainerHook: func(context.Context, *containersv1alpha1.ContainerCreateRequestSpec) (string, error) {
		called = true
		return "container-id", nil
	}}
	r := newContainerCreateReconciler(t, e, request)

	reconcileContainerCreate(t, r, request)

	assert.Assert(t, !called)
	var latest containersv1alpha1.ContainerCreateRequest
	assert.NilError(t, r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest))
	assertContainerCreateCondition(t, &latest, containersv1alpha1.ContainerCreateRequestConditionSettled, metav1.ConditionTrue, "Errored")
	assertContainerCreateCondition(t, &latest, containersv1alpha1.ContainerCreateRequestConditionFailed, metav1.ConditionTrue, "Interrupted")
}

func TestContainerCreateRequestDeletedAfterTTL(t *testing.T) {
	settled := metav1.Condition{
		Type:               containersv1alpha1.ContainerCreateRequestConditionSettled,
		Status:             metav1.ConditionTrue,
		Reason:             "ContainerCreated",
		LastTransitionTime: metav1.NewTime(time.Now().Add(-2 * terminalRequestTTL)),
	}
	request := newContainerCreateRequest(settled)
	// The TTL path runs before the engine check, so the test doesn't need an
	// engine.
	r := newContainerCreateReconciler(t, nil, request)
	r.containerCreateInFlight[request.UID] = struct{}{}

	reconcileContainerCreate(t, r, request)

	var latest containersv1alpha1.ContainerCreateRequest
	err := r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest)
	assert.Assert(t, apierrors.IsNotFound(err), "got %v", err)
	_, inFlight := r.containerCreateInFlight[request.UID]
	assert.Assert(t, !inFlight)
}

func TestContainerCreateRequestRequeuesBeforeTTL(t *testing.T) {
	settled := metav1.Condition{
		Type:               containersv1alpha1.ContainerCreateRequestConditionSettled,
		Status:             metav1.ConditionTrue,
		Reason:             "ContainerCreated",
		LastTransitionTime: metav1.Now(),
	}
	request := newContainerCreateRequest(settled)
	r := newContainerCreateReconciler(t, nil, request)

	result := reconcileContainerCreate(t, r, request)

	assert.Assert(t, result.RequeueAfter > 0)
	var latest containersv1alpha1.ContainerCreateRequest
	assert.NilError(t, r.Get(t.Context(), client.ObjectKeyFromObject(request), &latest))
}

func TestGuestMounts(t *testing.T) {
	tests := []struct {
		name       string
		windows    bool
		source     string
		target     string
		wantSource string
		wantErr    bool
	}{
		{name: "inside home", source: "/home/user/data", target: "/data", wantSource: "/home/user/data"},
		{name: "home itself", source: "/home/user/", target: "/data", wantSource: "/home/user"},
		{name: "cleaned into home", source: "/home/user/a/../b", target: "/data", wantSource: "/home/user/b"},
		{name: "outside home", source: "/etc", target: "/data", wantErr: true},
		{name: "sibling with home as prefix", source: "/home/username", target: "/data", wantErr: true},
		{name: "escapes home", source: "/home/user/../other", target: "/data", wantErr: true},
		{name: "relative source", source: "data", target: "/data", wantErr: true},
		{name: "relative target", source: "/home/user/data", target: "data", wantErr: true},
		{name: "comma in source", source: "/home/user/a,b", target: "/data", wantErr: true},
		{name: "colon in target", source: "/home/user/data", target: "/da:ta", wantErr: true},
		{name: "windows drive path", windows: true, source: `C:\Users\user\data`, target: "/data", wantSource: "/mnt/c/Users/user/data"},
		{name: "windows forward slashes", windows: true, source: "D:/data", target: "/data", wantSource: "/mnt/d/data"},
		{name: "windows relative", windows: true, source: `data`, target: "/data", wantErr: true},
		{name: "windows without drive", windows: true, source: `\data`, target: "/data", wantErr: true},
		{name: "windows UNC", windows: true, source: `\\server\share`, target: "/data", wantErr: true},
		{name: "windows colon after translation", windows: true, source: `C:\a:b`, target: "/data", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mounts := []containersv1alpha1.ContainerMount{{Source: tc.source, Target: tc.target, ReadOnly: true}}
			got, err := guestMounts(mounts, tc.windows, "/home/user")
			if tc.wantErr {
				assert.Assert(t, cerrdefs.IsInvalidArgument(err), "got %v", err)
				return
			}
			assert.NilError(t, err)
			assert.DeepEqual(t, got, []containersv1alpha1.ContainerMount{{Source: tc.wantSource, Target: tc.target, ReadOnly: true}})
		})
	}
}
