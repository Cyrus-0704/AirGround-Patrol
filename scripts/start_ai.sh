#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work
export TMPDIR="$PWD/.work" XDG_CACHE_HOME="$PWD/.work/cache"
export HF_HOME="$PWD/.work/hf" HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
export TORCH_HOME="$PWD/.work/torch" TORCHINDUCTOR_CACHE_DIR="$PWD/.work/inductor"
export CUDA_CACHE_PATH="$PWD/.work/cuda-linux" TRITON_CACHE_DIR="$PWD/.work/triton"
export VLLM_CONFIG_ROOT="$PWD/.work/vcfg" VLLM_CACHE_ROOT="$PWD/.work/vcache"
export VLLM_NO_USAGE_STATS=1 DO_NOT_TRACK=1 PYTHONDONTWRITEBYTECODE=1
# The WSL /mnt/f mount cannot bind Linux IPC sockets. Keep sockets in RAM.
export VLLM_RPC_BASE_PATH="/dev/shm"
export LD_LIBRARY_PATH="$PWD/.deps/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-/usr/lib/wsl/lib}"
model="$PWD/models/Qwen3.5-0.8B"
if [[ ! -f "$model/config.json" ]]; then
    echo "缺少本地模型，请先运行 python3 scripts/fetch_model.py" >&2
    exit 1
fi
case "${1:-vllm}" in
    vllm)
        if [[ -x .deps/vllm/bin/python ]]; then export PATH="$PWD/.deps/vllm/bin:$PATH"; fi
        exec python -m vllm.entrypoints.cli.main serve "$model" \
            --served-model-name Qwen/Qwen3.5-0.8B --host 127.0.0.1 --port 8000 \
            --max-model-len 4096 --max-num-seqs 3 --max-num-batched-tokens 2048 \
            --limit-mm-per-prompt '{"image":1,"video":0}' --mm-processor-cache-gb 0 \
            --mm-processor-kwargs '{"max_pixels":409600}' \
            --enforce-eager --gpu-memory-utilization 0.62 --kv-cache-memory-bytes 536870912 --skip-mm-profiling
        ;;
    transformers)
        exec python3 -B machine2/inference/model.py
        ;;
    windows)
        : "${PATROL_WIN_PY:?设置 PATROL_WIN_PY 为 WSL 可访问的 Windows Python 路径}"
        exec python3 -B machine2/inference/server.py "$PATROL_WIN_PY"
        ;;
    *) echo "用法: bash scripts/start_ai.sh [vllm|transformers|windows]" >&2; exit 2 ;;
esac
