# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

load '../../helpers/load'

# limavm templates must not start the control plane, so this runs without one.

local_teardown_file() {
    rdd svc delete || :
}

@test 'limavm templates lists the embedded stock templates while the control plane is stopped' {
    rdd svc create
    # Run from its source tree, rdd is in developer mode and logs at debug level.
    # A packaged rdd logs at warn level, so set warn to check the stderr its users see.
    run_e -0 rdd --log-level=warn limavm templates
    assert_line "default"
    assert_stderr --partial "control plane is not running"
    run -0 --separate-stderr rdd svc status --output=json
    assert_jq_raw .running false "${output}"
}
