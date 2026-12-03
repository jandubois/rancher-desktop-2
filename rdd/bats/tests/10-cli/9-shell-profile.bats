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

# powershell_file runs a script file in Windows PowerShell, with the CR removed
# from the end of each output line.
powershell_file() { # <script> [args...]
    powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$@" | no_cr
}

@test '--path prints the line that puts the bin directory on PATH' {
    run -0 rdd svc paths bin_dir
    bin_dir=${output}
    if is_windows; then
        run -0 cygpath --unix "${bin_dir}"
        bin_dir=${output}
    fi
    run -0 --separate-stderr rdd shell-profile bash --path
    assert_output "export PATH=\"${bin_dir}:\$PATH\""
    eval "${output}"
    run -0 type -P kubectl
    assert [ "${output}" -ef "${bin_dir}/kubectl${EXE}" ]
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

# Cobra's PowerShell completion script gets its candidates by running the
# command as typed, so the bin directory has to be on PATH, and --path puts it
# there. TabExpansion2 is the function that PowerShell runs when the user
# presses TAB.
@test '--path and --completions make PowerShell complete rdd and kubectl' {
    skip_on_unix "the test needs Windows PowerShell"
    script=${BATS_TEST_TMPDIR}/complete.ps1
    cat >"${script}" <<'EOF'
param($Rdd)
& $Rdd shell-profile powershell --path --completions | Out-String | Invoke-Expression
foreach ($line in 'rdd svc pa', 'kubectl ge') {
    "$line => " + ((TabExpansion2 -inputScript $line -cursorColumn $line.Length).CompletionMatches.CompletionText -join ',')
}
EOF
    run -0 host_path "${script}"
    script=${output}
    run -0 host_path "${PATH_REPO_ROOT}/bin/rdd${EXE}"
    rdd_exe=${output}
    # For each completion request, cobra writes a "Completion ended with
    # directive" line to stderr, and its PowerShell script tries to discard it.
    # But when powershell.exe runs the script the way this test does, those
    # lines still reach its stderr, so the test checks only stdout. In an
    # interactive console, users don't see them when they press TAB.
    run -0 --separate-stderr powershell_file "${script}" "${rdd_exe}"
    assert_output - <<'EOF'
rdd svc pa => paths
kubectl ge => get
EOF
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
