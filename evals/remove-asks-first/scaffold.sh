#!/usr/bin/env bash
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
# The checkouts stay outside the working directory, where the sandbox lets refs delete one: a run
# that does not ask really loses the ref, instead of being stopped by the sandbox.
readable_refs_home
toolkit_fixture
register_toolkit
