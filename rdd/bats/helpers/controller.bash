# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

# Delete a resource. Does not return a failure if the resource doesn't exist.
# Will return a failure if the CRD for the resource_type is not established.
delete_resource() {
    local resource_type=$1
    local name=$2

    rdd ctl delete "${resource_type}" "${name}" -n "${RDD_NAMESPACE}" --grace-period=0 --ignore-not-found
}

# Assert that resource count matches expected value
assert_resource_count() {
    local resource_type=$1
    local controller_name=$2
    local name=$3
    local expected=$4

    run rdd ctl get "${resource_type}" -n "${RDD_NAMESPACE}" -l "app.kubernetes.io/managed-by=${controller_name},app.kubernetes.io/instance=${name}" -o json
    if [[ "${status}" -eq 0 ]]; then
        run -0 jq '.items | length' <<<"${output}"
    else
        output="0"
    fi
    assert_output "${expected}"
}

# Wait for resources to reach expected count
wait_for_resource_count() {
    local resource_type=$1
    local controller_name=$2
    local name=$3
    local expected=$4

    try --max 30 --delay 1 -- assert_resource_count "${resource_type}" "${controller_name}" "${name}" "${expected}"
}

get_resource_status() {
    local resource_type=$1
    local name=$2
    local field=$3

    rdd ctl get "${resource_type}" "${name}" -n "${RDD_NAMESPACE}" -o jsonpath="{.status.${field}}"
}

assert_resource_status() {
    local resource_type=$1
    local name=$2
    local field=$3
    local expected=$4

    run -0 get_resource_status "${resource_type}" "${name}" "${field}"
    assert_output "${expected}"
}

wait_for_resource_status() {
    local resource_type=$1
    local name=$2
    local field=$3
    local expected=$4

    try --max 30 --delay 1 -- assert_resource_status "${resource_type}" "${name}" "${field}" "${expected}"
}

# Wait for a specific condition status field on a resource.
# Example:
# wait_for_resource_condition ImagePullRequest request-1 Failed reason PullFailed
wait_for_resource_condition() {
    local resource_type=$1
    local name=$2
    local condition_type=$3
    local field=$4
    local expected=$5

    wait_for_resource_status "${resource_type}" "${name}" \
        "conditions[?(@.type==\"${condition_type}\")].${field}" "${expected}"
}

patch_resource() {
    local resource_type=$1
    local name=$2
    local patch=$3

    rdd ctl patch "${resource_type}" "${name}" -n "${RDD_NAMESPACE}" --type='merge' -p="${patch}"
}

# Apply a ContainerCreateRequest named <name>. Its spec comes on stdin,
# indented by two spaces.
apply_container_create_request() { # <name>
    local spec
    spec=$(cat)
    rdd ctl apply -f - <<EOF
apiVersion: containers.rancherdesktop.io/v1alpha1
kind: ContainerCreateRequest
metadata:
  name: $1
  namespace: ${RDD_NAMESPACE}
spec:
${spec}
EOF
}

# Print the status, reason and message of the Failed condition of the
# ContainerCreateRequest <name>. The Settled condition's reason is Errored
# for every failure, so only the Failed condition says what went wrong.
container_create_failed_condition() { # <name>
    rdd ctl get containercreaterequest "$1" --namespace="${RDD_NAMESPACE}" \
        --output=jsonpath='{range .status.conditions[?(@.type=="Failed")]}{.status} {.reason}: {.message}{end}'
}

# Wait until the ContainerCreateRequest <name> succeeds, and set CONTAINER_ID
# to the ID of the container it created. The suite's local_teardown removes
# the container.
wait_for_container_created() { # <name>
    wait_for_resource_condition ContainerCreateRequest "$1" Settled status True
    run -0 container_create_failed_condition "$1"
    assert_output --regexp '^False Succeeded: '
    assert_resource_status ContainerCreateRequest "$1" 'conditions[?(@.type=="Settled")].reason' ContainerCreated
    run -0 get_resource_status ContainerCreateRequest "$1" name
    assert_output
    CONTAINER_ID=${output}
}

# Wait until the ContainerCreateRequest <name> fails with <reason>.
wait_for_container_create_failed() { # <name> <reason>
    wait_for_resource_condition ContainerCreateRequest "$1" Settled status True
    run -0 container_create_failed_condition "$1"
    assert_output --regexp "^True $2: "
}

setup_rdd_control_plane() {
    local controllers=${1:-"*"}

    # Bound delete so a stuck prior daemon cannot hang the helper for the
    # full 5m stopWaitTimeout, and let the bounded delete fail loudly: a
    # timed-out delete leaves the instance directory behind, which turns
    # `create` into a no-op and leaks the prior controller set into the
    # next suite.
    rdd svc delete --timeout=120s
    rdd svc create --controllers="${controllers}"
    rdd svc start
}

# Delete a LimaVM and wait until it is gone.
delete_limavm() {
    local name=$1
    local namespace=$2

    # Without --wait=false, rdd ctl delete waits up to a week for the LimaVM to
    # go away, so a finalizer that never comes off would hang the whole suite.
    # The bounded wait below fails the test instead.
    rdd ctl delete limavm "${name}" --namespace "${namespace}" --wait=false
    # Wrap with an outer timeout because rdd ctl wait --timeout may not be
    # enforced when the reconciler is stalled. On WSL2, a failed
    # wsl.exe --unregister can deadlock wslservice.exe, blocking all
    # subsequent wsl.exe calls (including store.Inspect in the reconciler).
    # If the wait hangs, kill wslservice.exe to recover.
    if ! timeout 90 rdd ctl wait --for=delete "limavm/${name}" --namespace "${namespace}" --timeout=60s; then
        if is_windows; then
            MSYS_NO_PATHCONV=1 taskkill.exe /F /IM wslservice.exe || true
        fi
        false
    fi
}

# assert_action_consumed reports success once the reconciler has
# removed the action annotation, which is how we know the dispatch
# has completed.
assert_action_consumed() {
    local cid=$1
    run -0 rdd ctl get container "${cid}" --namespace="${RDD_NAMESPACE}" \
        -o "jsonpath={.metadata.annotations['containers\.rancherdesktop\.io/action']}"
    refute_output
}

# request_action sets the action annotation and blocks until the
# reconciler removes it. The annotation is a one-shot trigger.
request_action() {
    local cid=$1 action=$2
    rdd ctl annotate container "${cid}" --namespace="${RDD_NAMESPACE}" --overwrite \
        "containers.rancherdesktop.io/action=${action}"
    try --max 30 --delay 1 -- assert_action_consumed "${cid}"
}

assert_last_action() {
    local cid=$1 action=$2 state=$3
    run -0 rdd ctl get container "${cid}" --namespace="${RDD_NAMESPACE}" \
        -o jsonpath='{.status.lastAction.action}={.status.lastAction.state}'
    assert_output "${action}=${state}"
}
