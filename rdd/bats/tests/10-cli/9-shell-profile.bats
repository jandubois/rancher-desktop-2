# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: SUSE LLC
# SPDX-FileCopyrightText: The Rancher Desktop Authors

load '../../helpers/load'

# The control plane fills the bin directory when it starts.

local_setup_file() {
    rdd svc start
}

local_teardown_file() {
    rdd svc delete || :
}

@test '--path prints the line that puts the bin directory on PATH' {
    run -0 rdd svc paths bin_dir
    bin_dir=${output}
    run -0 --separate-stderr rdd shell-profile bash --path
    assert_output "export PATH=\"${bin_dir}:\$PATH\""
}

@test '--completions loads the completions of rdd, kubectl and nerdctl in bash' {
    sep=/
    if is_windows; then
        sep=\\
    fi
    run -0 rdd svc paths bin_dir
    prefix=${output}${sep}
    run -0 --separate-stderr rdd shell-profile bash --completions
    assert_line "eval \"\$(\"${prefix}rdd${EXE}\" completion bash)\""
    assert_line "eval \"\$(\"${prefix}kubectl${EXE}\" completion bash)\""
    assert_line "eval \"\$(\"${prefix}nerdctl${EXE}\" completion bash)\""
    eval "${output}"
    run -0 complete -p rdd
    assert_output --partial __start_rdd
    run -0 complete -p kubectl
    assert_output --partial __start_kubectl
    run -0 complete -p nerdctl
    assert_output --partial __start_nerdctl
}

@test 'shell-profile needs --path or --completions' {
    run -1 --separate-stderr rdd shell-profile bash
    assert_stderr --partial 'at least one of the flags in the group [path completions] is required'
}

@test 'shell-profile rejects an unknown shell' {
    run -1 --separate-stderr rdd shell-profile ksh --path
    assert_stderr --partial 'invalid argument \"ksh\"'
}

@test 'shell-profile --completions rejects tcsh' {
    run -1 --separate-stderr rdd shell-profile tcsh --completions
    assert_stderr --partial "completion scripts aren't available for tcsh"
}
