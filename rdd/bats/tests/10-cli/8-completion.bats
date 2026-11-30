# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

load '../../helpers/load'

# Completion requests must not start anything, so these run without a control
# plane.

local_teardown_file() {
    rdd svc delete || :
}

@test '--log-level completes the log levels' {
    run -0 --separate-stderr rdd __complete --log-level ''
    assert_line debug
    refute_line panic
    assert_line ':4'
}

@test '--instance completes existing instances' {
    rdd svc create
    run -0 --separate-stderr rdd __complete --instance ''
    assert_line "${RDD_INSTANCE}"
}

@test '--instance completes only as the first word' {
    run -0 --separate-stderr rdd __complete --inst
    assert_line --regexp '^--instance'
    run -0 --separate-stderr rdd __complete svc --inst
    refute_line --regexp '^--instance'
    run -0 --separate-stderr rdd __complete --log-level debug --inst
    refute_line --regexp '^--instance'
    run -0 --separate-stderr rdd __complete --instance "${RDD_INSTANCE}" --inst
    refute_line --regexp '^--instance'
}

@test '--instance before the word being completed selects the instance' {
    run -0 --separate-stderr rdd __complete --instance "${RDD_INSTANCE}" svc crea
    assert_line --regexp '^create'
}

@test 'ctl completes the subcommands of kubectl' {
    run -0 --separate-stderr rdd __complete ctl ''
    assert_line --regexp '^get'
}

@test 'ctl flags are kubectl flags, without the global flags of rdd' {
    run -0 --separate-stderr rdd __complete ctl get --log
    refute_line --regexp '^--log-level'
    run -0 --separate-stderr rdd __complete ctl get --nam
    assert_line --regexp '^--namespace'
}

@test 'ctl wait-condition completes its own flags without the global flags of kubectl' {
    run -0 --separate-stderr rdd __complete ctl wait-condition --
    assert_line --regexp '^--reason'
    assert_line --regexp '^--since'
    assert_line --regexp '^--timeout'
    assert_line --regexp '^--namespace'
    refute_line --regexp '^--server'
    refute_line --regexp '^--kubeconfig'
    refute_line --regexp '^--help'
    refute_line --regexp '^--version'
    run -0 --separate-stderr rdd __complete ctl wait
    assert_line --regexp '^wait-condition'
    run -0 --separate-stderr rdd __complete ctl -n foo wait
    refute_line --regexp '^wait-condition'
}

@test 'kubectl completes the subcommands of kubectl' {
    run -0 --separate-stderr rdd __complete kubectl ''
    assert_line --regexp '^get'
}

@test 'yq completes the subcommands of yq' {
    run -0 --separate-stderr rdd __complete yq ''
    assert_line --regexp '^eval'
}

@test 'enum flags complete their allowed values' {
    run -0 --separate-stderr rdd __complete svc paths --output ''
    assert_line json
    assert_line shell
}

@test 'svc paths completes the keys' {
    run -0 --separate-stderr rdd __complete svc paths ''
    assert_line lima_home
    run -0 --separate-stderr rdd __complete svc paths lima_home ''
    refute_line lima_home
}

@test 'limavm log completes the VM directories of Lima, but not _config' {
    run -0 rdd svc paths lima_home
    mkdir -p "${output}/test-vm" "${output}/_config"
    run -0 --separate-stderr rdd __complete limavm log ''
    assert_line test-vm
    refute_line _config
}

@test '--controllers completes *, the API groups and the controllers' {
    run -0 --separate-stderr rdd __complete svc create --controllers ''
    assert_line '*'
    assert_line app
    assert_line limavm
    refute_line namespace
    assert_line ':6'
}

@test '--controllers completes exclusions after a comma, without listed names' {
    run -0 --separate-stderr rdd __complete svc start --controllers 'app,-'
    assert_line 'app,-*'
    assert_line 'app,-limavm'
    refute_line 'app,-app'
    refute_line 'app,limavm'
    assert_line ':6'
}

@test 'limavm create completes the stock templates without a control plane' {
    run -0 --separate-stderr rdd __complete limavm create test-vm ''
    assert_line template:fedora
    refute_line --regexp '^template:_'
}

@test 'set completes property names without a control plane' {
    run -0 --separate-stderr rdd __complete set ''
    assert_line 'containerEngine.name='
    assert_line ':6'
}

@test 'set completes the values that a property accepts' {
    run -0 --separate-stderr rdd __complete set containerEngine.name=
    assert_line containerEngine.name=containerd
    run -0 --separate-stderr rdd __complete set running=
    assert_line running=true
    run -0 --separate-stderr rdd __complete set kubernetes.version=
    assert_line kubernetes.version=stable
}

@test 'nerdctl completion is empty without a control plane' {
    run -0 --separate-stderr rdd __complete nerdctl ''
    assert_output ':4'
}

@test 'run completes command names from PATH' {
    mkdir -p "${BATS_TEST_TMPDIR}/bin"
    touch "${BATS_TEST_TMPDIR}/bin/rdd-test-tool${EXE}" "${BATS_TEST_TMPDIR}/bin/rdd-test-data"
    chmod +x "${BATS_TEST_TMPDIR}/bin/rdd-test-tool${EXE}"
    # shellcheck disable=SC2030 # Each test sets its own PATH
    export PATH="${BATS_TEST_TMPDIR}/bin:${PATH}"
    run -0 --separate-stderr rdd __complete run rdd-test-
    assert_line rdd-test-tool
    refute_line rdd-test-data
    assert_line ':0'
}

@test 'run hands completion to a cobra tool' {
    run -0 --separate-stderr rdd __complete run rdd svc ''
    assert_line --regexp '^paths'
    run -0 --separate-stderr rdd __complete run -- rdd svc ''
    assert_line --regexp '^paths'
}

# During completion the terminal is rdd's stdin; the tool must not read keys
# meant for the shell. Prints what the tool printed, then the unread input.
complete_run_then_read_stdin() {
    rdd __complete run helm ''
    cat
}

@test 'run completion keeps stdin from the tool' {
    skip_on_windows "Go's exec finds only files with a PATHEXT extension"
    # A helm in the instance's bin directory would win over the fake.
    run -0 rdd svc paths bin_dir
    assert_file_not_exists "${output}/helm${EXE}"

    mkdir -p "${BATS_TEST_TMPDIR}/bin"
    printf '#!/bin/sh\ncat\necho :4\n' >"${BATS_TEST_TMPDIR}/bin/helm"
    chmod +x "${BATS_TEST_TMPDIR}/bin/helm"
    # shellcheck disable=SC2030,SC2031 # Each test sets its own PATH
    export PATH="${BATS_TEST_TMPDIR}/bin:${PATH}"
    run -0 --separate-stderr complete_run_then_read_stdin <<<marker
    assert_output - <<'EOF'
:4
marker
EOF
}

# If rdd ran touch with the completion request, touch would create the file
# created-by-completion.
@test 'run never hands completion to an unknown command' {
    cd "${BATS_TEST_TMPDIR}"
    run -0 --separate-stderr rdd __complete run touch created-by-completion ''
    assert_output ':0'
    assert_file_not_exists created-by-completion
}
