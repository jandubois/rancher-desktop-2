# bats

This directory contains [BATS] tests for Rancher Desktop Daemon.

[BATS]: https://bats-core.readthedocs.io/

## Execution environment

Commands are executed with the working directory set to the directory containing
this file, i.e. `.../bats/`.

Tests that need WebSocket support in `curl` skip under macOS's `/usr/bin/curl`.
To run them, install Homebrew's curl with `brew install curl` and set
`PATH="$(brew --prefix curl)/bin:$PATH"`.
