#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .work
export TMPDIR="$PWD/.work"
mode=${1:-local}
if (( $# )); then shift; fi
case "$mode" in
    local|replay|flight|gateway|compute) ;;
    *) echo "用法: bash scripts/run.sh local | flight [总端IP] | compute [总端IP] | gateway [监听IP] | replay [文件]" >&2; exit 2 ;;
esac
target=$mode
[[ $mode != local ]] || target=all
[[ $mode != replay ]] || target=gateway
available=""
if [[ -x ./patrol ]]; then available=$(./patrol --roles 2>/dev/null || true); fi
if [[ "$available" != "flight compute gateway" && "$available" != "$target" ]]; then
    bash scripts/build.sh ROLE="$target"
elif [[ -n $(find common machine1 machine2 -type f \( -name "*.c" -o -name "*.h" \) -newer patrol -print -quit) || main.c -nt patrol || Makefile -nt patrol ]]; then
    # Refresh an older distribution on its next launch, keeping all installed roles.
    if [[ "$available" == "flight compute gateway" ]]; then target=all; fi
    bash scripts/build.sh ROLE="$target"
fi
if [[ $mode == replay ]]; then
    exec ./patrol gateway --replay "${1:-recordings/demo-v12.agp}"
fi
if [[ $mode == gateway || $mode == flight ]]; then
    host=${1:-127.0.0.1}
    if (( $# )); then shift; fi
    exec ./patrol "$mode" --host "$host" "$@"
fi

# The shell owns only the processes it starts, including during a failed startup.
children=()
cleanup() {
    trap - EXIT INT TERM
    for pid in "${children[@]}"; do kill -TERM "$pid" 2>/dev/null || true; done
    for pid in "${children[@]}"; do wait "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM
model_ready() { curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:8000/health >/dev/null 2>&1; }
backend=${PATROL_BACKEND:-vllm}
if [[ "$backend" == vllm ]]; then
    export PATROL_INFLIGHT=${PATROL_INFLIGHT:-3}
else
    export PATROL_INFLIGHT=${PATROL_INFLIGHT:-1}
fi
if [[ $mode == local ]]; then
    ./patrol gateway &
    children+=("$!")
    ./patrol flight &
    children+=("$!")
    echo "飞行模拟台   http://localhost:8081/"
    echo "地面指挥中心 http://localhost:8080/"
    echo "请让两个页面保持可见。Ctrl+C 退出本次启动的服务。"
fi
# Load the CPU classifier concurrently with the GPU service on a private loopback port.
if [[ -z ${PATROL_SCREEN_API:-} ]]; then
    py=.deps/vllm/bin/python
    [[ -x "$py" ]] || py=python3
    coproc SCREEN { exec env PYTHONPATH="$PWD/.deps/screen" "$py" -B machine2/inference/screen.py 2>.work/screen.log; }
    screen_pid=$SCREEN_PID
    screen_fd=${SCREEN[0]}
    children+=("$screen_pid")
fi
if [[ -z ${PATROL_API:-} ]] && ! model_ready; then
    echo "正在加载本机模型 ($backend)，初次启动可能需要数分钟。日志 .work/model-server.log"
    bash scripts/start_ai.sh "$backend" >.work/model-server.log 2>&1 &
    server=$!
    children+=("$server")
    until model_ready; do
        if ! kill -0 "$server" 2>/dev/null; then
            tail -20 .work/model-server.log >&2
            exit 1
        fi
        sleep 2
    done
fi
if [[ -n ${screen_pid:-} ]]; then
    if read -r -t 30 url <&"$screen_fd" && [[ $url == http://127.0.0.1:*/screen ]]; then
        export PATROL_SCREEN_API=$url
        echo "YOLO11n-cls INT8 已就绪 · CPU 初筛，候选送 Qwen。"
    else
        echo "初筛不可用，自动直送 Qwen。请检查 .work/screen.log" >&2
    fi
fi
./patrol compute --host "${1:-127.0.0.1}" &
children+=("$!")
# A screen failure must not stop the other roles. The C client falls back to Qwen.
critical=()
for pid in "${children[@]}"; do
    if [[ $pid != "${screen_pid:-}" ]]; then critical+=("$pid"); fi
done
wait -n "${critical[@]}"
