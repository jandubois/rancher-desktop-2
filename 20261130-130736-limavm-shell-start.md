# Deep Review: 20261130-130736-limavm-shell-start

| | |
|---|---|
| **Date** | 2026-11-30 13:07 |
| **Repo** | [rancher-sandbox/rancher-desktop-2](https://github.com/rancher-sandbox/rancher-desktop-2) |
| **Round** | 1 |
| **Author** | [@jandubois](https://github.com/jandubois) |
| **Branch** | `limavm-shell-start` |
| **Commits** | `f662b2427` Start the VM and wait for ssh in limavm shell |
| **Review SHA** | `f662b24274cd708d3f7f4db173e19d16b2a42309` |
| **Reviewers** | Claude Opus 5.5 (effort: high), Codex GPT 6 Astra (effort: high), Gemini 3.1 Pro (effort: default), Gemini 3.5 Flash (effort: default) |
| **Verdict** | **Merge with fixes**: the approach is sound; two defects need the patches below |
| **Wall-clock time** | `45 min 10 s (excludes 0 min 25 s waiting on 1 question)` |

---

## Executive Summary

The commit makes `rdd limavm shell` start a stopped VM and wait until ssh answers, with `--wait` and `--timeout` flags. The approach is sound, and the no-op ssh probe avoids running the caller's command twice. Two defects need fixing before merge. The command refuses the App's VM while it boots and tells the user to run `rdd start`, which they already did (I1). And the opt-in guest-metrics teardown now boots every stopped VM it inspects (I2).

---

## Code Changed Since This Review

The branch commit was amended after this review, from `f662b2427` to `aaa3b086d`. Line numbers cited in `limavm_shell.go`, `load.bash`, `limavm-running.bats` and `cmd_lima.md` no longer match the branch; the links still point at the review SHA.

---

## Critical Issues

None.

---

## Important Issues

I1. **The App's VM is refused while it boots** — `rdd/cmd/rdd/limavm_shell.go:103-111` [Claude Opus 5.5, Codex GPT 6 Astra, Gemini 3.1 Pro, Gemini 3.5 Flash]

```go
	running := limaVM.Spec.Running &&
		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
	if !running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
		}
```

`running` is false until the `Running` condition turns True, so an App VM whose `spec.running` is already `true` reaches the ownership check, and the command exits 1. That happens right after `rdd start --wait=false`, and after a controller restart, which resets the condition to `Unknown`. The advice to run `rdd start` is wrong in both cases.

Letting a booting App VM through to the existing wait on the `Running` condition would not be enough. The App template's provisioning step blocks Lima's readiness (`rdd/pkg/controllers/app/app/lima-template.yaml:99-102`), so `Running` stays False through provisioning, but ssh already answers. The merge-base let users open a shell during that window, and that window is when a stuck provision needs debugging.

```bash repro
# Save as rdd/bats/tests/32-app-controllers/zz-probe-shell-app.bats; run from the repo root:
# GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/32-app-controllers/zz-probe-shell-app.bats
load '../../helpers/load'

VM_NAME="rd"

local_setup_file() {
    setup_rdd_control_plane
}

running_condition() {
    rdd ctl get limavm "${VM_NAME}" --namespace "${RDD_APP_NAMESPACE}" \
        -o jsonpath='{.status.conditions[?(@.type=="Running")].status}/{.status.conditions[?(@.type=="Running")].reason}'
}

@test "shell waits for ssh while the App VM boots" {
    rdd ctl apply -f - <<EOF
apiVersion: app.rancherdesktop.io/v1alpha1
kind: App
metadata:
  name: app
spec:
  running: true
  kubernetes:
    enabled: false
EOF
    rdd ctl wait --for=create limavm/"${VM_NAME}" \
        --namespace "${RDD_APP_NAMESPACE}" --timeout=60s
    rdd ctl wait --for=jsonpath='{.spec.running}'=true limavm/"${VM_NAME}" \
        --namespace "${RDD_APP_NAMESPACE}" --timeout=60s
    run -0 running_condition
    echo "# Running condition before shell: ${output}" >&3
    refute_output --partial "True/"

    rdd limavm shell "${VM_NAME}" true

    run -0 running_condition
    echo "# Running condition after shell: ${output}" >&3
}
```

```text repro-output
# At the review SHA:
$ GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/32-app-controllers/zz-probe-shell-app.bats
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
../scripts/bats-with-timeout.sh 4500 bats-file ./lib/bats-core/bin/bats --timing "tests/32-app-controllers/zz-probe-shell-app.bats"
1..1
# Running condition before shell: /
not ok 1 shell waits for ssh while the App VM boots in 1924ms
# (from function `rdd' in file helpers/commands.bash, line 103,
#  in test file tests/32-app-controllers/zz-probe-shell-app.bats, line 35)
#   `rdd limavm shell "${VM_NAME}" true' failed
# app.app.rancherdesktop.io/app created
# limavm.lima.rancherdesktop.io/rd condition met
# limavm.lima.rancherdesktop.io/rd condition met
# time="2026-11-30T13:41:43-07:00" level=fatal msg="LimaVM \"rd\" is not running; run \"rdd start\" first"
bats-with-timeout: suite=bats-file instance=drshell elapsed=12s cap=4500s outcome=completed exit=1
make: *** [bats-file] Error 1
rc=2

# With the patch below applied:
$ GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/32-app-controllers/zz-probe-shell-app.bats
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
../scripts/bats-with-timeout.sh 4500 bats-file ./lib/bats-core/bin/bats --timing "tests/32-app-controllers/zz-probe-shell-app.bats"
1..1
# Running condition before shell: /
# Running condition after shell: False/Starting
ok 1 shell waits for ssh while the App VM boots in 27954ms
bats-with-timeout: suite=bats-file instance=drshell elapsed=37s cap=4500s outcome=completed exit=0
rc=0
```

Fix: start the VM only when `spec.running` is false, and otherwise go straight to the ssh probe. The patch also adds the regression test to `app.bats` right after the App starts, where the VM is already booting.

```diff patch
diff --git a/rdd/bats/tests/32-app-controllers/app.bats b/rdd/bats/tests/32-app-controllers/app.bats
index 97fb8a0d9..ac4b7a1e7 100644
--- a/rdd/bats/tests/32-app-controllers/app.bats
+++ b/rdd/bats/tests/32-app-controllers/app.bats
@@ -163,6 +163,13 @@ local_setup_file() {
         limavm/"${VM_NAME}" --namespace "${RDD_APP_NAMESPACE}" --timeout=30s
 }
 
+@test "shell waits for ssh while the App VM boots" {
+    run -0 rdd ctl get limavm "${VM_NAME}" --namespace "${RDD_APP_NAMESPACE}" \
+        -o jsonpath='{.status.conditions[?(@.type=="Running")].status}'
+    refute_output "True"
+    rdd limavm shell "${VM_NAME}" true
+}
+
 @test "wait for LimaVM Running condition to become true after start" {
     rdd ctl wait --for=condition=Running \
         limavm/"${VM_NAME}" --namespace "${RDD_APP_NAMESPACE}" --timeout=300s
diff --git a/rdd/cmd/rdd/limavm_shell.go b/rdd/cmd/rdd/limavm_shell.go
index f1feb26ee..dfbb046eb 100644
--- a/rdd/cmd/rdd/limavm_shell.go
+++ b/rdd/cmd/rdd/limavm_shell.go
@@ -19,7 +19,6 @@ import (
 	"github.com/sirupsen/logrus"
 	"github.com/spf13/cobra"
 
-	apimeta "k8s.io/apimachinery/pkg/api/meta"
 	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
 	watchtools "k8s.io/client-go/tools/watch"
 
@@ -100,9 +99,11 @@ func limaVMWaitForSSH(ctx context.Context, name string, timeout time.Duration) e
 	waitCtx, cancel := watchtools.ContextWithOptionalTimeout(ctx, timeout)
 	defer cancel()
 
-	running := limaVM.Spec.Running &&
-		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
-	if !running {
+	// A VM whose spec.running is already true is booting or running, so
+	// wait for ssh alone, not for the Running condition. That condition
+	// turns true only after provisioning finishes, but ssh accepts
+	// connections before that.
+	if !limaVM.Spec.Running {
 		// The App controller keeps the App VM's spec.running equal to the
 		// App's and reverts any other change, so starting the VM here would
 		// not stick.
diff --git a/rdd/docs/design/cmd_lima.md b/rdd/docs/design/cmd_lima.md
index 8fdc7837c..71e589998 100644
--- a/rdd/docs/design/cmd_lima.md
+++ b/rdd/docs/design/cmd_lima.md
@@ -60,7 +60,7 @@ Set `lima.rancherdesktop.io/restartRequested` annotation and `spec.running=true`
 
 Runs `CMD` inside a shell in the `NAME` instance, or opens an interactive shell if `CMD` is omitted.
 
-If the instance is not running, `rdd` sets `spec.running` to `true` and waits until the instance accepts ssh connections before it runs `CMD`. This does not work for the App's VM, because the App controller resets that VM's `spec.running` to match the App. For the App's VM, `rdd` fails and tells you to run `rdd start` instead.
+If the instance's `spec.running` is `false`, `rdd` sets it to `true`. Either way, `rdd` waits until the instance accepts ssh connections before it runs `CMD`. `rdd` does not start the App's VM, because the App controller resets that VM's `spec.running` to match the App. For a stopped App VM, `rdd` fails and tells you to run `rdd start` instead.
 
 - `--wait` (default `true`): Start the instance if needed and wait for ssh before running `CMD`. With `--wait=false`, `rdd` fails if the instance is not already running.
 - `--timeout` (default `5m`): Maximum time for starting and waiting together. A value of `0` waits indefinitely. If the deadline expires, `rdd` exits with code 4.
```

**Outcome:** Fixed in `aaa3b086d`, beyond the patch. The shell starts the VM only when `spec.running` is false, then waits until the VM is ready for ssh, not for `Running`. Ready means that no restart is pending, `Running` is not `Unknown`, and on a Linux guest that `/run/lima-ssh-ready` exists and no reboot is scheduled. A bare ssh connection was not enough, because a Lima boot script can end the session the command runs in. A timeout still exits 4, and `--wait=false` runs the command right away. The patch's `app.bats` test is in, plus two restart tests in `limavm-running.bats` and a unit test.

I2. **Guest-metrics capture now boots every stopped VM** — `rdd/bats/helpers/load.bash:115-119` [Claude Opus 5.5]

```bash
            metrics_timeout 30 rdd limavm shell "${vm}" systemd-analyze blame
            echo "=== ${vm}: journalctl -b ==="
            metrics_timeout 60 rdd limavm shell "${vm}" journalctl -b --no-pager
            echo "=== ${vm}: /proc/diskstats ==="
            metrics_timeout 30 rdd limavm shell "${vm}" cat /proc/diskstats
```

With `RDD_METRICS_GUEST=1`, `teardown_file` runs these three commands on every LimaVM before it stops the control plane. At the merge-base, a stopped VM failed each call at once. Now each call sets `spec.running=true` and waits for a boot, so the capture changes the state that it records.

A VM that never boots makes each call run to its full `metrics_timeout`. The probe below measured 120 s for one such VM. `rdd/bats/tests/33-lima-controllers/limavm-admission.bats` leaves four such VMs behind, so they would add about 8 minutes to its teardown (derived from that measurement). On a Mac without GNU `timeout`, `metrics_timeout` runs each call without a limit, so each call waits out the shell's 5-minute default. No workflow sets `RDD_METRICS_GUEST`, so only a developer who opts in sees this.

```bash repro
# Save as rdd/bats/tests/33-lima-controllers/zz-probe-metrics.bats; run from the repo root:
# GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/33-lima-controllers/zz-probe-metrics.bats
load '../../helpers/load'

PROBE_NS="probe-metrics"
# non-functional template, but passes Lima validation
TEMPLATE='images: [{"location":"https://foo.test."}]'

local_setup_file() {
    setup_rdd_control_plane
}

@test "guest metrics capture leaves a stopped VM stopped" {
    rdd ctl create namespace "${PROBE_NS}"
    rdd ctl create configmap "source-template" --namespace "${PROBE_NS}" \
        --from-literal="template=${TEMPLATE}"
    rdd limavm create "stopped-vm" "source-template" --namespace "${PROBE_NS}"

    start=${SECONDS}
    RDD_METRICS_GUEST=1 RDD_METRICS_DIR="${BATS_TEST_TMPDIR}" capture_guest_metrics
    echo "# capture_guest_metrics took $((SECONDS - start))s" >&3

    run -0 rdd ctl get limavm stopped-vm --namespace "${PROBE_NS}" -o jsonpath='{.spec.running}'
    assert_output "false"
}
```

```text repro-output
# At the review SHA:
$ GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/33-lima-controllers/zz-probe-metrics.bats
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
../scripts/bats-with-timeout.sh 4500 bats-file ./lib/bats-core/bin/bats --timing "tests/33-lima-controllers/zz-probe-metrics.bats"
1..1
# capture_guest_metrics took 120s
not ok 1 guest metrics capture leaves a stopped VM stopped in 121064ms
# (from function `__assert_stream' in file lib/bats-assert/src/assert_output.bash, line 244,
#  from function `assert_output' in file lib/bats-assert/src/assert_output.bash, line 125,
#  in test file tests/33-lima-controllers/zz-probe-metrics.bats, line 24)
#   `assert_output "false"' failed
# namespace/probe-metrics created
# configmap/source-template created
# time="2026-11-30T13:38:38-07:00" level=info msg="LimaVM \"stopped-vm\" created in namespace \"probe-metrics\" with template ConfigMap \"source-template\""
#
# -- output differs --
# expected : false
# actual   : true
# --
#
bats-with-timeout: suite=bats-file instance=drshell elapsed=131s cap=4500s outcome=completed exit=1
make: *** [bats-file] Error 1
rc=2

# With the patch below applied:
$ GOFLAGS=-buildvcs=false RDD_INSTANCE=drshell make -C rdd/bats bats-file FILE=tests/33-lima-controllers/zz-probe-metrics.bats
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
WSLENV=:CGO_CFLAGS:CGO_ENABLED:GOOS:GOARCH CGO_CFLAGS="-DSQLITE_ENABLE_DBSTAT_VTAB=1 -DSQLITE_USE_ALLOCA=1" CGO_ENABLED=1 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension with_distro" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:43:29Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:43:29Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:43:29Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/rdd ./cmd/rdd
# github.com/rancher-sandbox/rancher-desktop-daemon/cmd/rdd
ld: warning: ignoring duplicate libraries: '-lobjc'
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/rdd
bin/rdd: replacing existing signature
bin/rdd: signed Mach-O thin (arm64) [rdd-55554944e376301b80e73b8ab3ce404abb5ebca3]
ls -lh bin/rdd
-rwxr-xr-x@ 1 jan  staff   449M Nov 30 13:44 bin/rdd
WSLENV=:CGO_ENABLED:GOOS:GOARCH CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:44:01Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:44:01Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:44:01Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/app-controller ./cmd/app-controller
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/app-controller
bin/app-controller: replacing existing signature
bin/app-controller: signed Mach-O thin (arm64) [app-controller-55554944fec5dde5c7fd31ebb60d502c344c4b73]
ls -lh bin/app-controller
-rwxr-xr-x@ 1 jan  staff    32M Nov 30 13:44 bin/app-controller
WSLENV=:CGO_ENABLED:GOOS:GOARCH CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:44:01Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:44:01Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:44:01Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/containers-controller ./cmd/containers-controller
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/containers-controller
bin/containers-controller: replacing existing signature
bin/containers-controller: signed Mach-O thin (arm64) [containers-controller-555549441057b9821cae37768bef0708a6dedb60]
ls -lh bin/containers-controller
-rwxr-xr-x@ 1 jan  staff    56M Nov 30 13:44 bin/containers-controller
WSLENV=:GOOS:GOARCH GOOS=darwin GOARCH=arm64 \
	go run ./cmd/download-guest-deps --os darwin --arch arm64 \
		--dest overlay/build 
overlay/build/distro.raw.xz is up to date
overlay/build/mkcert is up to date
overlay/build/nerdctl-full.tar.gz is up to date
WSLENV=:CGO_ENABLED:GOOS:GOARCH CGO_ENABLED=1 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension with_distro" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:44:01Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:44:01Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:44:01Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/lima-controller ./cmd/lima-controller
# github.com/rancher-sandbox/rancher-desktop-daemon/cmd/lima-controller
ld: warning: ignoring duplicate libraries: '-lobjc'
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/lima-controller
bin/lima-controller: replacing existing signature
bin/lima-controller: signed Mach-O thin (arm64) [lima-controller-55554944aab61a1b12f43bada9f3b668c94aff07]
ls -lh bin/lima-controller
-rwxr-xr-x@ 1 jan  staff   349M Nov 30 13:44 bin/lima-controller
WSLENV=:CGO_ENABLED:GOOS:GOARCH CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:44:01Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:44:01Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:44:01Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/mock-controller ./cmd/mock-controller
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/mock-controller
bin/mock-controller: replacing existing signature
bin/mock-controller: signed Mach-O thin (arm64) [mock-controller-55554944a55dc229b34c3a9c893760f50496ae95]
ls -lh bin/mock-controller
-rwxr-xr-x@ 1 jan  staff    32M Nov 30 13:44 bin/mock-controller
WSLENV=:CGO_ENABLED:GOOS:GOARCH CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -tags="sqlite_omit_load_extension" -gcflags="all=" -ldflags="-X k8s.io/client-go/pkg/version.gitCommit=f662b2427 -X k8s.io/client-go/pkg/version.gitTreeState=dirty -X k8s.io/client-go/pkg/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/client-go/pkg/version.gitMajor=1 -X k8s.io/client-go/pkg/version.gitMinor=37 -X k8s.io/client-go/pkg/version.buildDate=2026-11-30T20:44:01Z -X k8s.io/component-base/version.gitCommit=f662b2427 -X k8s.io/component-base/version.gitTreeState=dirty -X k8s.io/component-base/version.gitVersion=v1.37.2+rdd-v2.0.0-alpha.3-156-gf662b24274cd70 -X k8s.io/component-base/version.gitMajor=1 -X k8s.io/component-base/version.gitMinor=37 -X k8s.io/component-base/version.buildDate=2026-11-30T20:44:01Z -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.Version=v2.0.0-alpha.3-156-gf662b2427.m -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.GitCommit=f662b2427 -X github.com/rancher-sandbox/rancher-desktop-daemon/pkg/version.BuildDate=2026-11-30T20:44:01Z -X github.com/lima-vm/lima/v2/pkg/version.Version=v2.3.1-0.20261114234254-7af9279669ab -s -w" -o bin/rdd-controller ./cmd/rdd-controller
codesign --force --verbose --entitlements macos-entitlements.plist --sign - bin/rdd-controller
bin/rdd-controller: replacing existing signature
bin/rdd-controller: signed Mach-O thin (arm64) [rdd-controller-55554944be85a5b0117731679d6f6f91634b5194]
ls -lh bin/rdd-controller
-rwxr-xr-x@ 1 jan  staff    32M Nov 30 13:44 bin/rdd-controller
../scripts/bats-with-timeout.sh 4500 bats-file ./lib/bats-core/bin/bats --timing "tests/33-lima-controllers/zz-probe-metrics.bats"
1..1
# capture_guest_metrics took 1s
ok 1 guest metrics capture leaves a stopped VM stopped in 1320ms
bats-with-timeout: suite=bats-file instance=drshell elapsed=10s cap=4500s outcome=completed exit=0
rc=0
```

Fix: pass `--wait=false` to all three calls. The suites never run the helper with the variable set, so the test exists only in the reproducer.

```diff patch
diff --git a/rdd/bats/helpers/load.bash b/rdd/bats/helpers/load.bash
index 2a57a8a06..58ac2f0f8 100644
--- a/rdd/bats/helpers/load.bash
+++ b/rdd/bats/helpers/load.bash
@@ -112,11 +112,11 @@ capture_guest_metrics() {
         [[ -n "${vm}" ]] || continue
         {
             echo "=== ${vm}: systemd-analyze blame ==="
-            metrics_timeout 30 rdd limavm shell "${vm}" systemd-analyze blame
+            metrics_timeout 30 rdd limavm shell --wait=false "${vm}" systemd-analyze blame
             echo "=== ${vm}: journalctl -b ==="
-            metrics_timeout 60 rdd limavm shell "${vm}" journalctl -b --no-pager
+            metrics_timeout 60 rdd limavm shell --wait=false "${vm}" journalctl -b --no-pager
             echo "=== ${vm}: /proc/diskstats ==="
-            metrics_timeout 30 rdd limavm shell "${vm}" cat /proc/diskstats
+            metrics_timeout 30 rdd limavm shell --wait=false "${vm}" cat /proc/diskstats
         } >"${RDD_METRICS_DIR}/guest-$(basename "${BATS_TEST_FILENAME:-unknown}" .bats)-${vm}.txt" 2>&1 || true
     done < <(rdd ctl get limavms --all-namespaces \
         --output=jsonpath='{range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null || true)
```

**Outcome:** Fixed in `aaa3b086d`, differently from the patch. The shell always starts a stopped VM, whatever `--wait` says, and `capture_guest_metrics` shells only into VMs whose `spec.running` is true, with `--wait=false`. The `--wait=false` test moved to `limavm-cli.bats`, where it checks that the shell starts the VM.

---

## Suggestions

S1. **A deadline during the start step's API calls exits 1, not 4** — `rdd/cmd/rdd/limavm_shell.go:113-115` [Codex GPT 6 Astra]

```go
		if err := limaVMSetRunningAction(waitCtx, name, true, true, 0); err != nil {
			return err
		}
```

`limaVMSetRunningAction` now runs its lookup and patch under `waitCtx` and returns their errors unclassified. A deadline that expires during those calls exits 1, though `cmd_lima.md` promises 4. Only the lookup and the patch return unclassified errors, and both are short, so a realistic `--timeout` almost always expires in the watch or the probe loop, which classify their errors. Codex's extracted-function probe, re-run for this report, shows exit code 1 for that case.

Fix: return `cliexit.Classify(err)`.

**Outcome:** Fixed in `aaa3b086d` as suggested.

S2. **The ssh wait is silent and retries errors that cannot clear** — `rdd/cmd/rdd/limavm_shell.go:123` [Claude Opus 5.5, Gemini 3.5 Flash]

```go
		logrus.Debugf("ssh to %q is not ready: %v", name, lastErr)
```

`limaVMShellAction` forces `logrus.InfoLevel` at line 55, after the root command has applied `--log-level`, so this new debug line never prints. Line 55 predates this commit. The loop also retries errors that a retry cannot fix, such as `instance has configuration errors` from `guestexec.Inspect`. So the user waits out the whole `--timeout`, five minutes by default, without any output, and then gets exit code 4. The final error does include the last attempt's error.

Fix: log one Info line after the first failed probe, and keep the user's log level instead of forcing Info. Optionally, return at once on `Inspect` configuration errors.

**Outcome:** Fixed in `aaa3b086d`. The first failed probe logs an Info line with its reason, and later ones log at Debug. The forced Info level predates the branch and is tracked separately; configuration errors still retry until the timeout.

S3. **`try` wrappers now hide regressions in the new wait** — `rdd/bats/tests/33-lima-controllers/limavm-running.bats:169-170` [Claude Opus 5.5]

```bash
    # SSH inside the guest may not be ready immediately after Running=True
    try --max 12 --delay 5 -- assert_shell_succeeds "${VM_NAME}" uname -s
```

`rdd limavm shell` now probes ssh itself, so this retry works around a lag that the command already handles. It would also hide a broken probe loop, since the test passes on any later attempt. Without the wrapper, the test checks the wait right after `Running=True` on a freshly booted VM. The new tests don't cover that case. The same applies at lines 538-539.

Fix: drop `try` and its comment at both sites.

**Outcome:** Fixed in `aaa3b086d`. Both `try` wrappers and their helper are gone.

S4. **The probe error ends in `: ` when ssh prints nothing** — `rdd/cmd/rdd/limavm_shell.go:142-144` [Gemini 3.5 Flash]

```go
	if out, err := sshCmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%w: %s", err, strings.TrimSpace(string(out)))
	}
```

When ssh exits without output, as when the deadline kills the probe, the error ends in `: `, and the final timeout message ends in `(last attempt: <error>: )`.

Fix: add the separator only when the output is non-empty.

**Outcome:** Fixed in `aaa3b086d` as suggested. Two older sites with the same pattern, outside this branch, are tracked separately.

---

## Design Observations

### Concerns

- (future) `--wait` repeats setup work. At the merge-base, the command set up a client once (`getKubeClient`, which runs `ensureServiceRunning`), looked up the LimaVM, read Lima's store and ran ssh, and `--wait=false` still takes that path. With `--wait`, `limaVMWaitForSSH` does its own client setup and lookup first, so a call to an already-running VM costs a second setup and lookup and an extra ssh round trip. Starting a VM adds a third setup and lookup inside `limaVMSetRunningAction`. Every probe iteration also re-reads the instance from Lima's store. [Claude Opus 5.5, Gemini 3.5 Flash]

**Outcome:** Declined. The repeated setup is local API calls made before an ssh connection, and it changes no behaviour.

### Strengths

- The no-op probe avoids running the caller's command twice when ssh exits 255, and it leaves the caller's stdin unread. [Claude Opus 5.5, Codex GPT 6 Astra, Gemini 3.1 Pro, Gemini 3.5 Flash]
- One deadline covers both the start and the ssh wait, and `cliexit.Classify` maps a probe-loop timeout to exit 4; an overlay probe confirmed the mapping. [Claude Opus 5.5, Codex GPT 6 Astra, Gemini 3.5 Flash]

---

## Testing Assessment

- Required (I1): the patch adds `shell waits for ssh while the App VM boots` to `app.bats`, right after the App starts, so it doesn't need an extra boot.
- I2's test exists only in the reproducer, because the suites never run `capture_guest_metrics` with the variable set.
- Optional (S3): without the `try` wrappers, two existing tests would check the ssh wait right after `Running=True`.
- Not covered: the probe loop's own timeout at line 126. Reaching it needs a VM that Lima reports running while ssh stays unreachable, and the existing fixtures don't provide one.
- Run for this report: build, vet, the `cmd/rdd` and `guestexec` unit tests, and lint at the review SHA, all passing. Both reproducers failed at the review SHA and passed with the patches. With both patches applied, `app.bats` (57 tests), `limavm-cli.bats` (16) and `limavm-running.bats` (47, two skipped) passed, and the new `app.bats` test failed without the Go change. Fork CI on `f662b2427`: UI E2E 46502657296 passed, and BATS 46502657067 passed all 15 jobs.

**Outcome:** The required `app.bats` test is in, and S3's wrappers are gone. The I2 capture path and the probe loop's own timeout stay untested. The helper is opt-in for developers and no workflow enables it, and the timeout needs a fixture VM with ssh unreachable.

---

## Documentation Assessment

`cmd_lima.md:63` said the command "does not work for the App's VM". It works on a running App VM and only refuses to start a stopped one [Gemini 3.5 Flash]. I1's patch rewrites the paragraph. The `Long` help text already says the command does not start the App's VM, and it stays correct.

**Outcome:** Fixed in `aaa3b086d`. The section now also states the readiness rules and what `--wait=false` does.

---

## Acknowledged Limitations

- The command probes ssh with `true` instead of retrying the caller's command, because ssh exits 255 both when it cannot connect and when the remote command exits 255, and a retry cannot replay stdin (`limavm_shell.go:85-89`). Do not re-suggest retrying the caller's command.
- Refusing to start a stopped App VM is correct, because the App controller reverts any change to that VM's `spec.running`. Do not re-suggest starting it from `limavm shell`.

---

## Agent Performance Retro

### [Claude Opus 5.5]

Claude found I1, and it was the only agent to read the changed command's callers outside the diff, which produced I2 and S3. Its I1 fix kept the wait on the `Running` condition, which would still lock users out during provisioning, so the patch follows Codex's variant. It marked I1 `Unproven` instead of claiming a run it could not make, and its one probe (the exit-code mapping) ran as reported.

### [Codex GPT 6 Astra]

Codex alone saw that the App template's provisioning holds the `Running` condition False while ssh works, and the I1 patch follows from that observation. Its extracted-function probe reproduced as quoted when re-run, and it also exposed the unclassified deadline. Codex rated that Important. The report rates it a Suggestion (S1), because only two short API calls can hit the deadline unclassified. It skipped one unit test whose failure path could start a service, as the prompt asks.

### [Gemini 3.1 Pro]

Gemini Pro found I1 with the right mechanism and Claude's fix, but cited lines 48-52 for code at 103-110. It marked the other four files clean, `limavm-running.bats` (S3) included, and ran no probe.

### [Gemini 3.5 Flash]

Flash raised I1, the silenced debug line (merged into S2), and the trailing separator (S4). It ran both of its probes, but neither exercised the reviewed code. One retyped the predicate, and the other tested logrus itself. One tool call failed on a module-cache path that does not exist. The two Gemini models agree only on I1, so that agreement counts as one opinion.

### Summary

| | Claude Opus 5.5 | Codex GPT 6 Astra | Gemini 3.1 Pro | Gemini 3.5 Flash |
|---|---|---|---|---|
| Duration | 6m 17s | 8m 54s | 7m 24s | 14m 09s |
| Findings | 2I 2S | 1I 1S | 1I | 1I 2S |
| Tool calls | 47 (Bash 46, Read 1) | 25 (shell 19, stdin 6) | 18 (run_shell_command 18) | 54 (grep_search 25, read_file 15, run_shell_command 9) |
| Design observations | 3 | 2 | 1 | 4 |
| False positives | 0 | 0 | 0 | 0 |
| Unique insights | 2 | 1 | 0 | 1 |
| Files reviewed | 5 | 5 | 5 | 5 |
| Coverage misses | 0 | 0 | 0 | 0 |
| **Totals** | **2I 2S** | **1I 1S** | **1I** | **1I 2S** |
| Downgraded | 0 | 1 | 0 | 1 |
| Dropped | 0 | 0 | 0 | 0 |


Codex and Claude gave the most value. Codex chose the right fix for I1, and Claude found I2 by reading callers outside the diff. Outside this review, a separate Codex session that the author ran on the same commit reported I1 alone.

**Reconciliation**: Codex GPT 6 Astra pass 1 I2 (unclassified deadline): important → suggestion S1. Gemini 3.5 Flash pass 1 I2 (forced log level): important → suggestion, merged into S2. Gemini 3.5 Flash pass 1 S2 (doc wording) went into I1's patch and the Documentation Assessment, and its S3 (untested probe-loop timeout, also raised by Claude Opus 5.5) into the Testing Assessment.

---

## Review Process Notes

### Skill improvements

- When a change makes a command or function do more by default, such as a new default-on flag that starts a process, writes state or waits, list the repo's own callers outside the diff (scripts, test helpers, other commands) and check that each still wants the new default. A diagnostic or cleanup caller usually needs the old behavior and an explicit opt-out.

### Repo context updates

- [repo] The App VM's `Running` condition stays False until the App template's provisioning step finishes, because that step blocks Lima's readiness, while the guest already accepts ssh. Flag code that gates guest access on `Running=True`, because it locks users out during provisioning, which is when a stuck provision needs debugging. For a VM whose `spec.running` is already true, gate on an ssh probe instead.

---

## Appendix: Original Reviews

### [Claude Opus 5.5]

###### Executive Summary

The commit makes `rdd limavm shell` start a stopped VM and probe ssh with a no-op command before it runs the caller's command. It adds `--wait` and `--timeout` flags, both on by default, and refuses to start the App's VM. Two problems stand out. While the App's VM boots, the command refuses and says to run `rdd start` even after the user has run it (I1). The opt-in guest-metrics teardown now boots every stopped non-App VM, which adds minutes to a suite's teardown (I2).

###### Findings

###### Critical Issues

None.

###### Important Issues

I1. **The App's VM is refused while it boots, with advice to run `rdd start`, which was already run** — `rdd/cmd/rdd/limavm_shell.go:103-111` (important, new-feature)

```go
	running := limaVM.Spec.Running &&
		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
	if !running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
		}
```

`running` is false while the App's VM is booting: `spec.running` is true but the `Running` condition is not yet True. This happens after `rdd start --wait=false`, during the restart that `rdd set containerEngine.name=…` triggers (`app.bats:225`), and during crash recovery. The ownership check at line 109 then fails immediately and tells the user to run `rdd start`, which is wrong advice because the App is already starting. The comment's reason does not apply in this state. The App controller reverts `spec.running` only when it differs from the App's (`app_controller.go:442`, `:492`). Here both are true, so waiting would succeed, and waiting for ssh is what the commit message promises ("right after a start it could fail because sshd wasn't up yet").

Unproven: this needs a live control plane and VM, which the review sandbox forbids. The sketch test below was not run.

```bash
@test "shell waits for the App VM while it boots" {
    rdd start --wait=false
    run -0 rdd limavm shell "${VM_NAME}" true
    rdd stop
}
```

Fix: refuse only when the App's VM is meant to be stopped. Then reword `cmd_lima.md:63` to "when the App is stopped".

```diff
 	if !running {
-		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
+		owner := metav1.GetControllerOf(limaVM)
+		if !limaVM.Spec.Running && owner != nil && owner.Kind == appv1alpha1.AppKind {
 			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
 		}
```

I2. **`capture_guest_metrics` now boots every stopped non-App VM during teardown** — `rdd/bats/helpers/load.bash:115-119` (important, regression)

```bash
            metrics_timeout 30 rdd limavm shell "${vm}" systemd-analyze blame
            echo "=== ${vm}: journalctl -b ==="
            metrics_timeout 60 rdd limavm shell "${vm}" journalctl -b --no-pager
            echo "=== ${vm}: /proc/diskstats ==="
            metrics_timeout 30 rdd limavm shell "${vm}" cat /proc/diskstats
```

When `RDD_METRICS_GUEST=1`, `teardown_file` runs these three commands for every LimaVM in the cluster. At the merge-base, a stopped VM failed each call at once. With `--wait` on by default, each call now sets `spec.running=true` and waits for the boot.

`limavm-admission.bats:175-191` ends with four stopped VMs (`my-vm`, `vm1`, `vm2`, `vm3`) built from the non-functional template, and has no teardown. Each VM therefore uses up the full 30 + 60 + 30 s timeouts. That adds about 8 minutes to the teardown (derived from the timeouts above; not measured). On a macOS host without GNU `timeout`, `metrics_timeout` runs the command with no time limit (`scripts/metrics.bash:68-72`), so each call waits the 5-minute default, about 60 minutes in all. For a VM that can boot, the helper records a boot that its own teardown caused. The path is opt-in, and no workflow sets `RDD_METRICS_GUEST`.

Fix: add `--wait=false` to all three calls. A diagnostic capture must not change VM state.

###### Suggestions

S1. **The ssh wait is silent, and it retries permanent errors for the full five minutes** — `rdd/cmd/rdd/limavm_shell.go:123`

```go
		logrus.Debugf("ssh to %q is not ready: %v", name, lastErr)
```

Line 55 (which predates this change) calls `logrus.SetLevel(logrus.InfoLevel)`. That runs after `setLogOptions`, so `--log-level=debug` and `RDD_LOG_LEVEL` have no effect and this line can never print. The loop also retries every error, including ones a retry cannot fix:
- `instance has configuration errors` from `guestexec.Inspect`
- a missing ssh binary from `sshutil.NewSSHExe`
- ssh authentication failures
- a VM that Lima reports Running even though its requirements failed (`hostagent.go:548-554` sets `Running` together with `Degraded`)

At the merge-base, a VM whose `Running` condition was True and whose ssh failed gave an immediate error. Now the user sees no output for up to 5 minutes, then exit 4. The final message still carries `lastErr`.

Fix: print one `logrus.Infof("waiting for ssh to %q", name)` after the first failed probe. Optionally, stop at once on `Inspect` configuration errors.

S2. **`try` wrappers now hide regressions in the new wait** — `rdd/bats/tests/33-lima-controllers/limavm-running.bats:169-170`, `:537-538`

```bash
    # SSH inside the guest may not be ready immediately after Running=True
    try --max 12 --delay 5 -- assert_shell_succeeds "${VM_NAME}" uname -s
```

`rdd lima shell` now probes ssh itself, so this retry and its comment work around a lag that the CLI already handles. The retry also hides a regression in that handling. If the probe loop broke, these tests would still pass on the retry. Without the wrapper, they would test the wait right after `Running=True` on a freshly booted VM, which the new test (starting from a stopped VM) does not cover.

Fix: drop `try` and the comment at both sites, and call `rdd lima shell` directly.

###### Design Observations

**Concerns**

- (future) Starting a VM now builds three clients and runs three lookups: `getKubeClient` and `findLimaVM` run in `limaVMWaitForSSH`, again in `limaVMSetRunningAction`, and again in `limaVMGuestExec`. Each `getKubeClient` call reruns `ensureServiceRunning`, which does `service.Wait` and a discovery-ConfigMap read. When the VM is already running, the command also costs one extra `Inspect` and one extra ssh round trip. On Windows, `SSHOptsRemovingControlPath` drops the shared connection, so that round trip is a full handshake. Passing the client and the `*LimaVM` from `limaVMWaitForSSH` down to the other two calls would cut the duplicate API work. The probe itself is still justified, because Lima reports Running even when its requirements failed.

**Strengths**

- The doc comment's case for a no-op probe instead of retrying the caller's command is sound. ssh's exit code 255 can come from the connection or from the remote command, so a retry could run the command twice, and stdin cannot be replayed.
- One `waitCtx` covers both the start and the probe. A probe confirmed that `Classify` maps the error with two `%w` verbs to exit code 4.

###### Testing Assessment

- Required tests: I1 (the App's VM while it boots). The change adds a wait for exactly this case, and nothing covers it. The sketch is in I1.
- Optional: S2 (dropping the `try` wrappers would test the wait right after `Running=True`).
- Not kept: the probe loop's own timeout path (line 126). `limavm-cli.bats` "lima shell --timeout fails when VM cannot boot" times out inside `limaVMSetRunningAction`, not in the probe loop. Reaching line 126 needs a VM that Lima reports Running while ssh stays unreachable, which no existing fixture provides.
- Existing tests that cover new paths:
  - "shell starts a stopped VM and waits for ssh": start plus probe.
  - "shell --wait=false fails when VM is not running": the opt-out.
  - "shell does not start the stopped App VM": the refusal.

###### Documentation Assessment

`rdd/docs/design/cmd_lima.md:63` matches the code as it stands. If I1 is fixed, change "For the App's VM, `rdd` fails" to "when the App is stopped". The `Long` help text at `limavm_shell.go:36-40` needs the same change.

###### Coverage Summary

- `rdd/bats/tests/32-app-controllers/app.bats`: I1 (missing test for the booting case). The new test is otherwise correct.
- `rdd/bats/tests/33-lima-controllers/limavm-cli.bats`: reviewed, no issues. The `local_teardown` namespace delete cleans up `shell-timeout-vm`, as it does for the sibling tests.
- `rdd/bats/tests/33-lima-controllers/limavm-running.bats`: S2.
- `rdd/cmd/rdd/limavm_shell.go`: I1, S1.
- `rdd/docs/design/cmd_lima.md`: reviewed; follows I1.
- Outside the diff: `rdd/bats/helpers/load.bash` calls the changed command (I2).

Verification:
- **Executed:** an overlay probe test, `.scratch/probe/classify_probe_test.go` run through `go test -overlay` in `pkg/cli/exit`. `Classify` on the line-126 error returned `ok=true code=4`, which confirms exit code 4 on the probe-loop timeout.
- **Reasoned from source:**
  - I1: `app_controller.go:442` and `:492`.
  - I2: `load.bash:109-123`, `metrics.bash:63-72` and `limavm-admission.bats:175-191`.
  - S1: `main.go:55-74` and `limavm_shell.go:55`; Lima `hostagent.go:540-554` at v2.3.1-0.20261114234254-7af9279669ab from the module cache.
- **Not run:** BATS tests and any `rdd` invocation, because both need a live control plane or VM, which the sandbox forbids.
- **Supplied by the prompt:** build, vet, test and lint results.

### [Codex GPT 6 Astra]

| Review | Result |
|---|---|
| Commit | `f662b2427` |
| Verdict | Changes requested |

###### Executive Summary

The change adds automatic VM startup and an SSH readiness wait to `limavm shell`, with useful integration coverage. Two issues remain: the new gate blocks access to an already-starting VM even when SSH is available, and a deadline during the startup API update returns exit code 1 instead of the documented 4.

###### Findings

###### Critical Issues

None.

###### Important Issues

I1. **Allow SSH access when VM startup is already requested** — `rdd/cmd/rdd/limavm_shell.go:103-110` (important, regression)

```go
	running := limaVM.Spec.Running &&
		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
	if !running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
```

With `spec.running=true` and `Running=False/Starting`, lines 103–110 reject the App VM immediately; for standalone VMs, line 113 waits for the condition before trying SSH. That condition can remain false during provisioning (`rdd/pkg/controllers/app/app/lima-template.yaml:99-111`), despite SSH being usable.

The merge-base called guest execution directly (`rdd/cmd/rdd/limavm_shell.go:51,74` at the base revision), allowing diagnostic access during this window. The new behavior produces either a misleading refusal or a timeout. The ownership rationale applies to changing a stopped App VM’s desired state, not to waiting for an already-requested startup.

The following isolated reproduction covers I1 and I2. It extracts both production functions unchanged and substitutes API/SSH boundaries.

```python repro
# Save as .scratch/reproduce-shell-review.py; run from the repo root:
# python3 .scratch/reproduce-shell-review.py
from pathlib import Path
import os
import subprocess

root = Path.cwd()
probe = root / '.scratch/shell-review-repro'
probe.mkdir(parents=True, exist_ok=True)

def extract(file, name):
    source = (root / file).read_text()
    start = source.index('func ' + name + '(')
    return source[start:source.index('\n}', start) + 2]

source = '''package main
import (
 "context"
 "errors"
 "fmt"
 "os"
 "time"
 "github.com/sirupsen/logrus"
 apimeta "k8s.io/apimachinery/pkg/api/meta"
 metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
 watchtools "k8s.io/client-go/tools/watch"
 "sigs.k8s.io/controller-runtime/pkg/client"
 appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
 limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
 cliexit "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/cli/exit"
)
const sshProbeInterval = time.Second
var vm *limav1alpha1.LimaVM
var slowPatch bool
var probes int
type probeClient struct{}
func getKubeClient(context.Context) (*probeClient, error) { return &probeClient{}, nil }
func findLimaVM(context.Context, *probeClient, string) (*limav1alpha1.LimaVM, error) { return vm, nil }
func (*probeClient) Patch(ctx context.Context, _ client.Object, _ client.Patch, _ ...client.PatchOption) error {
 if slowPatch { <-ctx.Done(); return ctx.Err() }
 return nil
}
func watchUntil(ctx context.Context, _ *probeClient, _ client.ObjectKey, check func(*limav1alpha1.LimaVM) bool) error {
 if check(vm) { return nil }
 <-ctx.Done()
 return ctx.Err()
}
func limaVMProbeSSH(context.Context, string) error { probes++; return nil }
func main() {
 logrus.SetLevel(logrus.PanicLevel)
 failed := false
 for _, tc := range []struct {
  name string
  owned, desired, ready, slow bool
  wantCode, wantProbes int
 }{
  {"starting App", true, true, false, false, 0, 1},
  {"starting standalone", false, true, false, false, 0, 1},
  {"patch deadline", false, false, false, true, 4, 0},
  {"stopped App control", true, false, false, false, 1, 0},
  {"ready App control", true, true, true, false, 0, 1},
  {"condition deadline control", false, false, false, false, 4, 0},
 } {
  vm = &limav1alpha1.LimaVM{ObjectMeta: metav1.ObjectMeta{Name: "rd", Namespace: "default"}}
  vm.Spec.Running = tc.desired
  status := metav1.ConditionFalse
  if tc.ready { status = metav1.ConditionTrue }
  vm.Status.Conditions = []metav1.Condition{{Type: "Running", Status: status}}
  if tc.owned {
   controller := true
   vm.OwnerReferences = []metav1.OwnerReference{{Kind: appv1alpha1.AppKind, Controller: &controller}}
  }
  slowPatch, probes = tc.slow, 0
  err := limaVMWaitForSSH(context.Background(), "rd", 20*time.Millisecond)
  code := 0
  if err != nil {
   code = 1
   var classified *cliexit.Error
   if errors.As(err, &classified) { code = classified.Code }
  }
  ok := code == tc.wantCode && probes == tc.wantProbes
  fmt.Printf("%s: pass=%t code=%d probes=%d error=%v\\n", tc.name, ok, code, probes, err)
  failed = failed || !ok
 }
 if failed { os.Exit(1) }
}
'''
source += extract('rdd/cmd/rdd/limavm_shell.go', 'limaVMWaitForSSH') + '\n'
source += extract('rdd/cmd/rdd/limavm.go', 'limaVMSetRunningAction') + '\n'
(probe / 'main.go').write_text(source)

env = dict(os.environ, GOTOOLCHAIN='local', GOTELEMETRY='off',
           GOPROXY='off', GOFLAGS='-modcacherw')
for key, path in {
    'GOMODCACHE': '.scratch/stage/gomodcache',
    'GOCACHE': '.scratch/go-cache',
    'GOTMPDIR': '.scratch/go-tmp',
    'TMPDIR': '.scratch/go-tmp',
}.items():
    env[key] = str(root / path)
    (root / path).mkdir(parents=True, exist_ok=True)

raise SystemExit(subprocess.call(
    ['go', '-C', 'rdd', 'run', '-race', str(probe / 'main.go')],
    env=env,
))
```

```text repro-output
starting App: pass=false code=1 probes=0 error=LimaVM "rd" is not running; run "rdd start" first
starting standalone: pass=false code=4 probes=0 error=failed waiting for LimaVM to be started: context deadline exceeded
patch deadline: pass=false code=1 probes=0 error=failed to update LimaVM: context deadline exceeded
stopped App control: pass=true code=1 probes=0 error=LimaVM "rd" is not running; run "rdd start" first
ready App control: pass=true code=0 probes=1 error=<nil>
condition deadline control: pass=true code=4 probes=0 error=failed waiting for LimaVM to be started: context deadline exceeded
exit status 1
```

Fix: Enter the ownership/start branch only when `spec.running` is false. Otherwise proceed to SSH probing. Remove the unused `apimeta` import. This preserves the stopped-App refusal and avoids rewriting an already-requested running state.

I2. **Classify deadlines from the startup API operations** — `rdd/cmd/rdd/limavm_shell.go:113-114` (important, new-feature)

```go
		if err := limaVMSetRunningAction(waitCtx, name, true, true, 0); err != nil {
			return err
```

Line 113 now passes the shell deadline into startup’s API reads and patch. However, `limaVMSetRunningAction` returns lookup and patch failures without classification (`rdd/cmd/rdd/limavm.go:460-470`). If that deadline expires before the condition watch, line 114 forwards an ordinary error.

Consequently, `main` exits 1 (`rdd/cmd/rdd/main.go:159-171`), contradicting the timeout contract at `rdd/docs/design/cmd_lima.md:66`. The existing timeout test exercises the later condition wait (`rdd/bats/tests/33-lima-controllers/limavm-cli.bats:214-218`), which already classifies its errors. The `patch deadline` case in I1’s reproduction demonstrates the uncovered path.

Fix: Return `cliexit.Classify(err)` at line 114. Add a test whose API patch waits for cancellation and returns `ctx.Err()`, asserting `CodeTimeout`.

###### Suggestions

None.

###### Design Observations

**Strengths**

- The no-op SSH probe avoids replaying a side-effecting command or consuming its input twice.
- Sharing one deadline across startup and SSH readiness, while leaving the eventual command outside that deadline, provides a useful timeout boundary.

###### Testing Assessment

- **Executed:** The extracted-function reproduction above, with `-race`, produced the three failures and three passing controls shown.
- **Executed:** A separate controller-runtime fake-client harness confirmed the same results. Its first run stopped at a missing fake-client field index; after registering `metadata.name`, it reached the intended branches.
- **Executed:** Selected safe tests in `./cmd/rdd` and `./pkg/guestexec` passed with `-race` and the Makefile’s SQLite settings. `TestRunHelpSkipsAppStart` was excluded because its failure path can start a service. The linker emitted a duplicate `-lobjc` warning.
- **Executed:** `git diff --check` passed; blame confirmed the flagged lines belong to this commit. No tracked files changed.
- **Supplied by the prompt:** Build, vet, ordinary unit tests, and lint passed. Cross-platform BATS covered stopped-VM startup, boot timeout, `--wait=false`, and stopped-App refusal.
- **Reasoned:** I1’s live provisioning scenario follows the controller and resolved Lima source. No live VM, BATS, or envtest execution was performed, as prohibited.
- **Environment:** Local execution used Go 1.27.4; the module declares 1.27.3.
- **Fix validation:** Suggested changes were reasoned against the existing assertions, not applied or executed under the review’s no-code-modification restriction; no fix diffs are supplied.

The additional regression cases requested with I1 and I2 are required because they depend on startup state and deadline timing, respectively.

###### Documentation Assessment

The command documentation covers the new flags and stopped-App restriction. Its exit-code promise needs the I2 correction. No separate documentation finding remains.

###### Acknowledged Limitations

- **Stopped App ownership:** “The App controller keeps the App VM's spec.running equal to the App's and reverts any other change” — `rdd/cmd/rdd/limavm_shell.go:106-108`. Refusing to start a stopped App VM is deliberate and appropriate. I1 concerns the distinct case where startup is already requested.
- **Command replay:** “ssh exits 255 when it cannot connect, but also when the remote command exits 255” and “A retry also could not replay the stdin” — `rdd/cmd/rdd/limavm_shell.go:86-89`. The separate probe appropriately avoids these limitations.

###### Coverage Summary

All coverage below is based on executed file reads and reasoned tracing.

| Changed file | Coverage |
|---|---|
| `rdd/bats/tests/32-app-controllers/app.bats` | Reviewed, no issues — stopped-App refusal and unchanged desired state |
| `rdd/bats/tests/33-lima-controllers/limavm-cli.bats` | Reviewed, no issues — boot-timeout fixture and exit-code assertion |
| `rdd/bats/tests/33-lima-controllers/limavm-running.bats` | Reviewed, no issues — `--wait=false`, restart through shell, subsequent lifecycle tests |
| `rdd/cmd/rdd/limavm_shell.go` | **I1, I2** — constructor, action, readiness helper, probe, inspection extraction, shared callers |
| `rdd/docs/design/cmd_lima.md` | **I2** — documented timeout exit code; remaining additions reviewed |

### [Gemini 3.1 Pro]

An elegant and thoughtful implementation. The SSH probe design correctly avoids double-executing the user's command and preserves stdin, and the timeout contexts are properly threaded and classified.

###### Executive Summary

This change updates `rdd limavm shell` to start the VM if it is stopped and wait for it to accept SSH connections before launching the shell. The implementation is robust, but the guard preventing the CLI from starting the App VM is too broad and inadvertently prevents the command from waiting for an App VM that is already booting.

###### Critical Issues

None.

###### Important Issues

I1. **`shell --wait` fails on a booting App VM** — `rdd/cmd/rdd/limavm_shell.go:48-52` (important, new-feature)

```go
	if !running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
		}
```

If the user runs `rdd limavm shell --wait` on the App VM while it is currently booting (`limaVM.Spec.Running` is `true`, but `Status.Conditions["Running"]` is not yet `True`), `!running` evaluates to `true`. The code then sees the App controller ownership and immediately fails.

This prevents `--wait` from waiting for an App VM that is already starting. The ownership check exists to prevent *starting* the VM (which the App controller would revert), but for a booting VM, no patch is necessary—the code can simply wait for the `Status` to update.

Fix: Gate the App VM rejection on `!limaVM.Spec.Running` so that a booting App VM bypasses the error and falls through to the wait logic.

```go
		if !limaVM.Spec.Running {
			if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
				return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
			}
		}
```

###### Suggestions

None.

###### Design Observations

**Strengths:**
- **No-op SSH probe:** Using `true` as the SSH command instead of retrying the user's actual command is a robust design. It avoids running the user's command twice if it failed with exit code 255 on the guest side, and prevents consuming the user's stdin during the probe phase.

###### Testing Assessment

The added BATS tests cover the timeout (`lima shell --timeout fails when VM cannot boot`), success (`shell starts a stopped VM and waits for ssh`), App VM rejection (`shell does not start the stopped App VM`), and `--wait=false` cases correctly using standard `run` and `assert_output` helpers. The gap identified in I1 is not covered, as no test covers `rdd limavm shell` against a booting App VM.

###### Documentation Assessment

`rdd/docs/design/cmd_lima.md` was correctly updated to reflect the new flags and the App VM restriction.

###### Coverage Summary

- `rdd/bats/tests/32-app-controllers/app.bats` — Reviewed, no issues
- `rdd/bats/tests/33-lima-controllers/limavm-cli.bats` — Reviewed, no issues
- `rdd/bats/tests/33-lima-controllers/limavm-running.bats` — Reviewed, no issues
- `rdd/cmd/rdd/limavm_shell.go` — I1
- `rdd/docs/design/cmd_lima.md` — Reviewed, no issues

### [Gemini 3.5 Flash]

| Metric | Value |
| --- | --- |
| Branch | `limavm-shell-start` |
| Verdict | Changes Requested |

###### Executive Summary

This change adds automatic VM startup and SSH connection waiting to `rdd limavm shell`, governed by `--wait` and `--timeout` flags. The headline issue is that the App VM check conflates desired running state with completed boot, causing `rdd limavm shell` to immediately abort with an error if the App's VM is already starting or restarting, rather than waiting for boot completion. Additionally, unconditional log-level assignment in `limaVMShellAction` silences `--debug` tracing during the SSH probe loop.

###### Findings

###### Critical Issues

None.

###### Important Issues

I1. **In-flight start of App VM incorrectly rejected as stopped** — `rdd/cmd/rdd/limavm_shell.go:104-118` (important, new-feature)

```go
	running := limaVM.Spec.Running &&
		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
	if !running {
		// The App controller keeps the App VM's spec.running equal to the
		// App's and reverts any other change, so starting the VM here would
		// not stick.
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
		}
```

`limaVMWaitForSSH` checks whether the VM is owned by the `App` inside `if !running` (lines 106–111). Because `running` requires both `limaVM.Spec.Running` and condition `Running == ConditionTrue` (lines 104–105), `running` evaluates to `false` when the App is starting or restarting and the LimaVM is currently booting (`Spec.Running == true`, but `Running` condition not yet `True`).

When this occurs, `limaVMWaitForSSH` immediately returns `LimaVM "rd" is not running; run "rdd start" first` (line 111). This aborts in-flight boots with misleading advice when the App was already started (e.g. via `rdd start --wait=false` or during a VM restart). For standalone VMs, line 113 waits for the booting VM to settle. For App VMs with `Spec.Running == true`, it should similarly wait for `Running=True` rather than failing.

```go repro
// Save as .scratch/app_vm_test.go; run with:
// GOMODCACHE=$PWD/.scratch/stage/gomodcache go test -v .scratch/app_vm_test.go
package main

import (
	"fmt"
	"testing"

	appv1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/app/v1alpha1"
	limav1alpha1 "github.com/rancher-sandbox/rancher-desktop-daemon/pkg/apis/lima/v1alpha1"
	apimeta "k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func shouldWait(limaVM *limav1alpha1.LimaVM) error {
	running := limaVM.Spec.Running &&
		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
	if !running {
		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", limaVM.Name)
		}
	}
	return nil
}

func TestAppVMStartingRejected(t *testing.T) {
	trueVal := true
	vm := &limav1alpha1.LimaVM{
		ObjectMeta: metav1.ObjectMeta{
			Name: "rd",
			OwnerReferences: []metav1.OwnerReference{
				{Kind: appv1alpha1.AppKind, Controller: &trueVal},
			},
		},
		Spec: limav1alpha1.LimaVMSpec{Running: true},
		Status: limav1alpha1.LimaVMStatus{
			Conditions: []metav1.Condition{
				{Type: "Running", Status: metav1.ConditionFalse, Reason: "Starting"},
			},
		},
	}
	if err := shouldWait(vm); err != nil {
		t.Fatalf("unexpected error for starting App VM: %v", err)
	}
}
```

```text repro-output
=== RUN   TestAppVMStartingRejected
    app_vm_test.go:41: unexpected error for starting App VM: LimaVM "rd" is not running; run "rdd start" first
--- FAIL: TestAppVMStartingRejected (0.00s)
FAIL
```

Fix:
```diff
-	running := limaVM.Spec.Running &&
-		apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running")
-	if !running {
-		// The App controller keeps the App VM's spec.running equal to the
-		// App's and reverts any other change, so starting the VM here would
-		// not stick.
-		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
-			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
-		}
-		// Pass timeout 0, because waitCtx already has the deadline.
-		if err := limaVMSetRunningAction(waitCtx, name, true, true, 0); err != nil {
-			return err
-		}
-	}
+	if !limaVM.Spec.Running {
+		// The App controller keeps the App VM's spec.running equal to the
+		// App's and reverts any other change, so starting the VM here would
+		// not stick.
+		if owner := metav1.GetControllerOf(limaVM); owner != nil && owner.Kind == appv1alpha1.AppKind {
+			return fmt.Errorf("LimaVM %q is not running; run \"rdd start\" first", name)
+		}
+	}
+	if !limaVM.Spec.Running || !apimeta.IsStatusConditionTrue(limaVM.Status.Conditions, "Running") {
+		// Pass timeout 0, because waitCtx already has the deadline.
+		if err := limaVMSetRunningAction(waitCtx, name, true, true, 0); err != nil {
+			return err
+		}
+	}
```

I2. **Unconditional `logrus.SetLevel` silences SSH probe debug logging** — `rdd/cmd/rdd/limavm_shell.go:55,121` (important, gap)

```go
func limaVMShellAction(cmd *cobra.Command, args []string) error {
	logrus.SetLevel(logrus.InfoLevel)
...
	logrus.Debugf("ssh to %q is not ready: %v", name, lastErr)
```

`limaVMShellAction` unconditionally calls `logrus.SetLevel(logrus.InfoLevel)` on line 55. When a user runs `rdd --debug limavm shell` or exports `RDD_LOG_LEVEL=debug`, the root command's `PersistentPreRunE` (`setLogLevel` in `main.go:74`) initializes logrus to `DebugLevel`. Line 55 immediately clobbers this with `InfoLevel`.

As a result, `logrus.Debugf("ssh to %q is not ready: %v", name, lastErr)` on line 121 (along with existing debug logs on lines 207, 214, and 217) is permanently suppressed, even when the user explicitly requests debug logging to diagnose connection issues.

```go repro
// Save as .scratch/loglevel_test.go; run with:
// GOMODCACHE=$PWD/.scratch/stage/gomodcache go test -v .scratch/loglevel_test.go
package main

import (
	"bytes"
	"testing"

	"github.com/sirupsen/logrus"
)

func TestDebugSilencedByInfoLevelOverride(t *testing.T) {
	var buf bytes.Buffer
	logrus.SetOutput(&buf)
	logrus.SetLevel(logrus.DebugLevel) // simulates rdd --debug

	// limaVMShellAction resets the level unconditionally
	logrus.SetLevel(logrus.InfoLevel)

	logrus.Debugf("ssh to %q is not ready: %v", "test-vm", "dial tcp: connection refused")
	if buf.Len() == 0 {
		t.Fatalf("expected debug message to be logged when --debug is set, but output was empty")
	}
}
```

```text repro-output
=== RUN   TestDebugSilencedByInfoLevelOverride
    loglevel_test.go:20: expected debug message to be logged when --debug is set, but output was empty
--- FAIL: TestDebugSilencedByInfoLevelOverride (0.00s)
FAIL
```

Fix:
```diff
-	logrus.SetLevel(logrus.InfoLevel)
+	if logrus.GetLevel() < logrus.InfoLevel {
+		logrus.SetLevel(logrus.InfoLevel)
+	}
```

###### Suggestions

S1. **SSH probe error formats trailing colon on empty stderr** — `rdd/cmd/rdd/limavm_shell.go:137-140` (suggestion, enhancement)

```go
	if out, err := sshCmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%w: %s", err, strings.TrimSpace(string(out)))
	}
```

If `sshCmd.CombinedOutput()` returns a non-nil error with empty output (e.g. if the process is terminated by signal or context timeout before printing to stderr), `strings.TrimSpace(string(out))` returns `""`. `fmt.Errorf("%w: %s", err, "")` leaves a trailing `: ` on the error string, which formats as `exit status 255: ` when embedded in the final timeout error `failed waiting for ssh to LimaVM %q: ... (last attempt: exit status 255: )` on line 124.

Fix:
```diff
 	if out, err := sshCmd.CombinedOutput(); err != nil {
+		if msg := strings.TrimSpace(string(out)); msg != "" {
+			return fmt.Errorf("%w: %s", err, msg)
+		}
+		return err
 	}
```

S2. **Design documentation overstates restriction on App VM** — `rdd/docs/design/cmd_lima.md:63-64` (suggestion, enhancement)

```markdown
This does not work for the App's VM, because the App controller resets that VM's `spec.running` to match the App. For the App's VM, `rdd` fails and tells you to run `rdd start` instead.
```

The documentation states unconditionally that `rdd limavm shell` does not work for the App's VM. Running commands in the App's VM via `rdd limavm shell rd` works when the App is running (and is documented in `docs/design/cmd_app.md:71` and exercised in `engine-containerd.bats:60`). The failure occurs only when attempting to start a stopped App VM. Phrasing it as a blanket failure for the App's VM can mislead users into believing `rdd limavm shell` cannot be used with the App's VM at all.

Fix:
```diff
-This does not work for the App's VM, because the App controller resets that VM's `spec.running` to match the App. For the App's VM, `rdd` fails and tells you to run `rdd start` instead.
+This does not start a stopped App VM, because the App controller resets that VM's `spec.running` to match the App. If the App's VM is stopped, `rdd` fails and tells you to run `rdd start` instead.
```

S3. **SSH probe loop timeout path is not exercised by integration tests** — `rdd/bats/tests/33-lima-controllers/limavm-cli.bats:208-220` (suggestion, enhancement)

In `limavm-cli.bats:208-220`, `@test "lima shell --timeout fails when VM cannot boot"` runs against a dummy template that fails during `limaVMSetRunningAction` (`watchUntil` for `Running=True`). As a result, the test never reaches the `for` probe loop in `limaVMWaitForSSH` (lines 119–128). The timeout and error wrapping logic on line 124 (`failed waiting for ssh to LimaVM...`) is left unexercised in the test suite. An integration or unit test where `Running=True` condition is met but SSH connections fail or time out would ensure this path remains covered.

Fix:
Add a test or mock case simulating a LimaVM with `Running=True` whose SSH port does not accept connections, asserting that `rdd limavm shell --timeout=...` exits with code 4 and outputs `failed waiting for ssh to LimaVM`.

###### Design Observations

###### Concerns

- `(in-scope)` Repeated calls to `store.Inspect` inside probe loop: `limaVMProbeSSH` invokes `limaVMInspect(ctx, name)` on every 1-second iteration (line 131). While necessary to read the dynamically assigned `SSHLocalPort` after boot, `store.Inspect` on WSL2 invokes `wsl.exe` subprocesses and connects to the hostagent socket. Once `store.Inspect` first returns `StatusRunning` with a non-zero `SSHLocalPort`, subsequent probes within the loop could reuse the resolved `inst` (or only re-inspect if the probe returns a connection-level error), avoiding repeated subprocess invocations every second.

###### Strengths

- The decision to use a dedicated no-op probe (`true`) rather than retrying the caller's command is sound: it prevents executing non-idempotent commands twice when a remote command exits 255, and avoids consuming standard input prematurely.
- Reusing `waitCtx` with `timeout 0` for `limaVMSetRunningAction` cleanly shares a single overall deadline across both the VM start and SSH readiness wait phases.
- When SSH multiplexing (`ControlMaster`) is enabled (macOS/Linux), a successful probe establishes the master socket so subsequent command execution in `limaVMGuestExec` connects instantaneously.

###### Testing Assessment

- **Required test** (I1): Test that `rdd limavm shell` with `--wait=true` waits for boot completion rather than failing when the App's VM has `spec.running == true` but has not yet completed boot (`Running` condition not yet `True`). Decided by Check 3 (How would a user see it? Users and scripts running `rdd start --wait=false && rdd limavm shell rd` or executing during VM restart receive a false failure telling them to run `rdd start`).
- **Optional test** (S3): Test exercising the SSH probe loop timeout on line 124 when `Running=True` is met but SSH connection fails. Decided by Check 1/3 (existing tests time out during `watchUntil` in `limaVMSetRunningAction`, leaving the SSH probe timeout unexercised).

###### Documentation Assessment

- S2 notes that `rdd/docs/design/cmd_lima.md:63-64` overstates the limitation on App VMs by stating that `rdd limavm shell` fails for the App's VM, rather than clarifying that it only fails to *start* a stopped App VM.

###### Commit Structure

Single commit `f662b2427` ("Start the VM and wait for ssh in limavm shell"). The commit message accurately states what changed and why, and the diff cleanly matches the scope.

###### Acknowledged Limitations

- Code comment on `rdd/cmd/rdd/limavm_shell.go:85-89`:
  > "It probes with a no-op command instead of retrying the caller's command. ssh exits 255 when it cannot connect, but also when the remote command exits 255, so a retry could run the command twice. A retry also could not replay the stdin that the first attempt consumed."

  The author evaluated retrying the caller's command vs. running a dedicated probe and documented the rationale for choosing the no-op probe. This limitation/tradeoff is valid and well-justified.

###### Coverage Summary

| File | Status | Notes |
| --- | --- | --- |
| `rdd/bats/tests/32-app-controllers/app.bats` | Reviewed, no issues | Covered lines 269–276 (`shell does not start the stopped App VM`). |
| `rdd/bats/tests/33-lima-controllers/limavm-cli.bats` | S3 | Covered lines 208–220 (`lima shell --timeout fails when VM cannot boot`). |
| `rdd/bats/tests/33-lima-controllers/limavm-running.bats` | Reviewed, no issues | Covered lines 187–209 and 229–234. |
| `rdd/cmd/rdd/limavm_shell.go` | I1, I2, S1 | Core command and probe implementation. |
| `rdd/docs/design/cmd_lima.md` | S2 | Design documentation for flags and behavior. |

*Verification notes:*
- `go vet` and `go build` verified across `cmd/rdd` and `pkg/guestexec` packages (supplied/clean).
- I1 reproduced via `.scratch/app_vm_test.go` confirming that `LimaVM` with `Spec.Running: true` and `Running: False` is rejected as stopped when owned by `App`.
- I2 reproduced via `.scratch/loglevel_test.go` confirming that unconditional `logrus.SetLevel(logrus.InfoLevel)` silences `logrus.Debugf` under `--debug`.
- Temporary probe files in `.scratch/` removed after test execution.

## Resolution

| | |
|---|---|
| **Addressed** | 2026-11-30 |
| **Commit** | `aaa3b086d Start the VM and wait for ssh in limavm shell` |

| # | Finding | Action | Reason |
|---|---------|--------|--------|
| 1 | Important #1: The App's VM is refused while it boots | Fixed | |
| 2 | Important #2: Guest-metrics capture now boots every stopped VM | Fixed | |
| 3 | Suggestion #1: A deadline during the start step's API calls exits 1, not 4 | Fixed | |
| 4 | Suggestion #2: The ssh wait is silent and retries errors that cannot clear | Fixed | |
| 5 | Suggestion #3: `try` wrappers now hide regressions in the new wait | Fixed | |
| 6 | Suggestion #4: The probe error ends in `: ` when ssh prints nothing | Fixed | |
| 7 | Testing Gap #1: Required test for the App's VM while it boots | Test written | |
| 8 | Testing Gap #2: I2's test exists only in the reproducer | Skipped | The helper is opt-in for developers, and no workflow enables it |
| 9 | Testing Gap #3: Optional test without the `try` wrappers | Fixed | |
| 10 | Testing Gap #4: The probe loop's own timeout is not covered | Skipped | Needs a fixture VM with ssh unreachable; an overlay probe confirmed the exit-4 mapping |
| 11 | Documentation Gap #1: `cmd_lima.md` said the command does not work for the App's VM | Documentation updated | |
| 12 | Design Concern #1: `--wait` repeats setup work | Skipped | The repeated setup is local API calls made before an ssh connection, and it changes no behaviour |
