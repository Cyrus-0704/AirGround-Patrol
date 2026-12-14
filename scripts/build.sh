#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work
export TMPDIR="$PWD/.work"
if [[ -x .deps/usr/bin/make ]]; then
    exec .deps/usr/bin/make "$@"
fi
exec make "$@"
