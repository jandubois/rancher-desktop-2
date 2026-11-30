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

@test 'kubectl completes the subcommands of kubectl' {
    run -0 --separate-stderr rdd __complete kubectl ''
    assert_line --regexp '^get'
}

@test 'yq completes the subcommands of yq' {
    run -0 --separate-stderr rdd __complete yq ''
    assert_line --regexp '^eval'
}
