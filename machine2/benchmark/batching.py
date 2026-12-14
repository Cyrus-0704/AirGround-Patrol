"""Verify simultaneous H.264 frame inference through vLLM's own Prometheus counters."""
import argparse
import json
import re
import statistics
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from threading import Barrier
from benchmark import HTTP, ROOT, MISSIONS, infer, samples

NAMES = ["vllm:num_requests_running", "vllm:generation_tokens_total",
         "vllm:iteration_tokens_total_count", "vllm:request_success_total"]
PATTERN = re.compile(r'^([^ {]+)(?:\{.*?\})?\s+([-0-9.e+]+)')


def counters(base):
    with HTTP.open(base + "/metrics", timeout=10) as response:
        body = response.read().decode()
    values = {}
    for line in body.splitlines():
        if line.startswith("vllm:"):
            match = PATTERN.match(line)
            if match and match[1] in NAMES:
                values[match[1]] = values.get(match[1], 0) + float(match[2])
    return values


def group(args, images, prompt, workers, out):
    def submit(barrier, item):
        barrier.wait(timeout=15)
        return infer(args, prompt, item)

    baseline = counters(args.base)
    peak = 0
    rows = []
    start = time.monotonic()
    with ThreadPoolExecutor(workers) as pool:
        for i in range(0, len(images), workers):
            batch = images[i:i + workers]
            barrier = Barrier(len(batch))
            futures = [pool.submit(submit, barrier, frame) for frame in batch]
            while not all(f.done() for f in futures):
                peak = max(peak, counters(args.base).get(NAMES[0], 0))
                time.sleep(.07)
            for future in futures:
                row = future.result()
                rows.append(row)
                out.write(json.dumps(dict(concurrency=workers, **row), ensure_ascii=False) + "\n")
            out.flush()
    elapsed = time.monotonic() - start
    final = counters(args.base)
    delta = {k: final[k] - baseline[k] for k in baseline if k in final}
    steps = delta.get(NAMES[2])
    tokens = delta.get(NAMES[1])
    per_step = tokens / steps if tokens and steps else None
    times = [r["ms"] for r in rows]
    return {"concurrency": workers, "requests": len(rows), "elapsed_s": round(elapsed, 3),
            "qps": round(len(rows)/elapsed, 3), "valid": sum(r["valid"] for r in rows),
            "correct": sum(r["correct"] for r in rows), "mean_ms": round(statistics.mean(times), 2),
            "p95_ms": sorted(times)[int(.95*len(times))],
            "running_peak": peak, "generated_tokens": tokens, "engine_iterations": steps,
            "tokens_per_iteration": round(per_step, 3) if per_step else None,
            "batched": bool(peak >= 2 and per_step and per_step > 1)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--model", default="Qwen/Qwen3.5-0.8B")
    parser.add_argument("--samples", type=Path, default=ROOT / "tests/samples/forest")
    parser.add_argument("--requests", type=int, default=12)
    args = parser.parse_args()
    if args.requests < 6 or args.requests % 6:
        parser.error("Use a positive multiple of 6 so every batch is full.")
    args.api = args.base + "/v1/chat/completions"
    prompt = MISSIONS["forest"]["prompt"]
    images = samples(args.samples, (args.requests + 4)//5)[:args.requests]
    output = ROOT / "results"
    output.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    with HTTP.open(args.base + "/version") as response:
        version = json.load(response)
    print("vLLM", version, flush=True)
    print("warmup", infer(args, prompt, images[0]), flush=True)
    report = {"version": version, "model": args.model, "runs": [], "started": stamp}
    with (output / ("batches-" + stamp + ".jsonl")).open("x", encoding="utf-8") as log:
        for n in (1, 2, 3):
            row = group(args, images, prompt, n, log)
            print(row, flush=True)
            report["runs"].append(row)
    report["note"] = ("Isolated endpoint, no speculative decoding. Running peak counted by the "
                      "vLLM exporter. Generated tokens divided by engine iterations includes prefill.")
    (output / "batches.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
