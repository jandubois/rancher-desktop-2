load '../../helpers/load'

@test 'a wrong number of arguments prints the usage' {
    run -1 rdd svc paths one two
    assert_line 'Usage:'
    assert_line --partial 'rdd service paths'
    assert_line --partial 'accepts at most 1 arg(s), received 2'
}

@test 'an unknown flag prints the usage' {
    run -1 rdd svc paths --no-such-flag
    assert_line 'Usage:'
    assert_line --partial 'unknown flag: --no-such-flag'
}

@test 'an unknown command prints the usage of rdd' {
    run -1 rdd no-such-command
    assert_line '  rdd [command]'
    assert_line --partial 'unknown command \"no-such-command\" for \"rdd\"'
}

@test 'a stray argument prints the usage' {
    run -1 rdd version extra
    assert_line 'Usage:'
    assert_line --partial 'unknown command \"extra\" for \"rdd version\"'
}

@test 'an unknown subcommand under a group prints the usage' {
    run -1 rdd svc no-such-command
    assert_line 'Usage:'
    assert_line --partial 'unknown command \"no-such-command\" for \"rdd service\"'
}

@test 'an unknown subcommand under the completion group prints the usage' {
    run -1 rdd completion no-such-shell
    assert_line 'Usage:'
    assert_line --partial 'unknown command \"no-such-shell\" for \"rdd completion\"'
}

@test 'a group without a subcommand prints its help' {
    run -0 rdd svc
    assert_line 'Available Commands:'
}

@test 'the usage of svc serve points at its options command' {
    run -1 rdd svc serve --no-such-flag
    assert_line 'Use "rdd service serve options" for a list of all flags available.'
}

@test 'an error from the command itself does not print the usage' {
    run -1 rdd svc paths no_such_key
    assert_line --partial 'unknown key'
    refute_line 'Usage:'
}
