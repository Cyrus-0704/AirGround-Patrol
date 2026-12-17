#!/usr/bin/env bash
# Run inside the Linux environment of the compute machine only.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .deps/bin .work
export TMPDIR="$PWD/.work" UV_CACHE_DIR="$PWD/.work/uv"
export UV_PYTHON_INSTALL_DIR="$PWD/.deps/python" UV_PYTHON_BIN_DIR="$PWD/.deps/bin"
export PATH="$PWD/.deps/bin:$PWD/.deps/tools/bin:$PATH"
export UV_LINK_MODE=copy UV_HTTP_RETRIES=5 UV_HTTP_TIMEOUT=120
if ! command -v uv >/dev/null; then
    python3 -m pip install --no-cache-dir --disable-pip-version-check --target .deps/tools uv
fi
uv python install 3.12
if [[ ! -x .deps/vllm/bin/python ]]; then
    uv venv --python 3.12 --managed-python .deps/vllm
fi
uv pip install --python .deps/vllm/bin/python vllm==0.35.0 requests
uv pip install --python .deps/vllm/bin/python --target .deps/screen --no-deps onnxruntime==1.23.2 flatbuffers
.deps/vllm/bin/python -B scripts/fetch_model.py
