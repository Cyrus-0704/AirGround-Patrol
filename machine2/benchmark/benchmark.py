#!/usr/bin/env python3
"""Real local VLM vs deterministic CPU simulation. Run from WSL or native Linux."""

import argparse
import base64
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from threading import Event
from urllib.request import Request, build_opener, ProxyHandler

ROOT = Path(__file__).resolve().parents[2]
LABELS = ("normal", "smoke", "fire", "both", "interference")
MISSIONS = json.loads((ROOT / "configs/inspection.json").read_text(encoding="utf-8"))
EVENTS = set(MISSIONS["forest"]["events"])
HTTP = build_opener(ProxyHandler({}))  # keep local image traffic off configured HTTP proxies


def samples(path, n):
    """Interleave labels in a fixed order. The request contains no label or file name."""
    sets = {}
    for label in LABELS:
        files = sorted((path / label).glob("*.jpg"))
        if len(files) < n:
            raise ValueError(f"{path / label}: {len(files)} JPEGs, expected at least {n}")
        sets[label] = files
    result = []
    for i in range(n):
        for label in LABELS:
            photo = sets[label][i].read_bytes()
            if not photo.startswith(b"\xff\xd8") or len(photo) > 2500000:
                raise ValueError(f"Invalid or oversized JPEG: {sets[label][i]}")
            result.append((label, sets[label][i].name, photo))
    return result


def parse_content(content, events=EVENTS):
    if not isinstance(content, str):
        return None
    text = content.strip()
    if text.startswith("\x60\x60\x60") and text.endswith("\x60\x60\x60"):
        text = text.split("\n", 1)[-1][:-3].strip()
    try:
        obj = json.loads(text)
    except ValueError:
        return None
    if not isinstance(obj, dict):
        return None
    if not isinstance(obj.get("event"), str) or obj["event"] not in events:
        return None
    if not isinstance(obj.get("evidence"), str) or not obj["evidence"].strip():
        return None
    return obj["event"]


def infer(args, prompt, sample, mission="forest"):
    label, name, image = sample
    url = "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii")
    fmt = json.loads((ROOT / "configs/response.json").read_text(encoding="utf-8"))
    fmt["json_schema"]["schema"]["properties"]["event"]["enum"] = MISSIONS[mission]["events"]
    if MISSIONS[mission].get("describe_first"):
        props = fmt["json_schema"]["schema"]["properties"]
        props["evidence"].pop("pattern",None)
        props["event"] = props.pop("event")
    body = {
        "model": args.model, "max_tokens": 256, "temperature": 0,
        "response_format": fmt,
        "chat_template_kwargs": {"enable_thinking": False},
        "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": url}}, {"type": "text", "text": prompt}]}]
    }
    req = Request(args.api, json.dumps(body).encode(), {"Content-Type": "application/json"})
    record = {"label": label, "name": name, "sha256": hashlib.sha256(image).hexdigest(),
              "expected": "normal" if label == "interference" else label}
    start = time.perf_counter()
    event = None
    try:
        with HTTP.open(req, timeout=90) as res:
            response = json.load(res)
        record["content"] = response["choices"][0]["message"]["content"]
        event = parse_content(record["content"], MISSIONS[mission]["events"])
        if event is None:
            record["error"] = "Invalid structured response"
    except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
        record["error"] = str(exc)[:300]
    # Evaluate smoke and fire, so both an ordinary and a foggy scene are negative controls.
    hazard = "normal" if event == "fog" else event
    record.update(ms=round((time.perf_counter() - start) * 1000, 2),
                  event=event, valid=event is not None, correct=hazard == record["expected"])
    return record


def cpu_counters():
    try:
        with open("/proc/stat", encoding="ascii") as f:
            values = [int(x) for x in f.readline().split()[1:9]]
        return sum(values), values[3] + values[4]
    except (OSError, ValueError, IndexError):
        return None


def used_memory():
    try:
        lines = Path("/proc/meminfo").read_text(encoding="ascii").splitlines()
        ram = {line.split(":")[0]: int(line.split()[1]) for line in lines}
        return round((ram["MemTotal"] - ram["MemAvailable"]) / 1024, 1)
    except (OSError, ValueError, KeyError, IndexError):
        return None


def used_gpu_memory():
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits", "-i", "0"],
            text=True, timeout=3, stderr=subprocess.DEVNULL)
        return int(out.strip())
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def monitor(stop):
    peak_ram = peak_vram = None
    while True:
        ram, vram = used_memory(), used_gpu_memory()
        if ram is not None:
            peak_ram = max(peak_ram or 0, ram)
        if vram is not None:
            peak_vram = max(peak_vram or 0, vram)
        if stop.wait(0.5):
            return peak_ram, peak_vram


def load(stop, ready):
    total = cycles = 0
    while not stop.is_set():
        # No shell or intermediate processes. Each child completes one bounded burst.
        with subprocess.Popen([str(ROOT / "patrol"), "sim-load"], cwd=ROOT, stdout=subprocess.PIPE,
                              text=True, stderr=subprocess.PIPE) as proc:
            ready.set()
            try:
                stdout, stderr = proc.communicate(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                raise
            if proc.returncode:
                raise RuntimeError(f"sim-load exit {proc.returncode}: {stderr[:200]}")
            data = json.loads(stdout)
            if data["count"] != 100000:
                raise RuntimeError("Incomplete simulation burst")
            total += data["schedule_ms"]
            cycles += 1
    if not cycles:
        raise RuntimeError("No simulation measurements")
    return cycles, round(total / cycles, 3)


def measure(args, prompt, images, mode, log):
    rows = []
    stop, ready = Event(), Event()
    first = cpu_counters()
    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=2) as pool:
        sensors = pool.submit(monitor, stop)
        simulation = pool.submit(load, stop, ready) if mode != "A" else None
        try:
            if simulation and not ready.wait(3):
                simulation.result(timeout=1)
                raise RuntimeError("Simulation did not start")
            if mode == "B":
                # No API calls here. Model weights stay resident between A and C.
                stop.wait(3)
            else:
                for i, sample in enumerate(images, 1):
                    if simulation and simulation.done():
                        simulation.result()
                    row = infer(args, prompt, sample)
                    log.write(json.dumps(dict(mode=mode, **row), ensure_ascii=False) + "\n")
                    log.flush()
                    rows.append(row)
                    print(f"{mode} {i}/{len(images)} {row['label']} -> {row['event']} "
                          f"{row['ms']:.0f} ms", flush=True)
        finally:
            stop.set()
        end = cpu_counters()
        elapsed = round(time.monotonic() - started, 3)
        ram, vram = sensors.result()
        cycles, schedule = simulation.result() if simulation else (0, None)
    cpu = None
    if first and end and end[0] > first[0]:
        cpu = round(100 * (1 - (end[1] - first[1]) / (end[0] - first[0])), 2)
    latencies = sorted(row["ms"] for row in rows if row["valid"])
    valid = len(latencies)
    stats = {
        "mode": mode, "cpu_pct": cpu, "ram_mb": ram, "vram_mb": vram, "elapsed_s": elapsed,
        "mean_ms": round(statistics.mean(latencies), 2) if valid else None,
        "p95_ms": latencies[math.ceil(0.95 * valid) - 1] if valid else None,
        "schedule_ms": schedule, "bursts": cycles, "total": len(rows), "valid": valid,
        "correct": sum(row["correct"] for row in rows),
        "failed_pct": round(100 * (len(rows) - valid) / len(rows), 2) if rows else None
    }
    print(json.dumps(stats), flush=True)
    return stats, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://127.0.0.1:8000/v1/chat/completions")
    parser.add_argument("--model", default=os.environ.get("PATROL_MODEL", "Qwen/Qwen3.5-0.8B"))
    parser.add_argument("--samples", type=Path, default=ROOT / "tests/samples/forest")
    parser.add_argument("--samples-per-class", type=int, default=12)
    args = parser.parse_args()
    if args.samples_per_class < 1:
        parser.error("--samples-per-class must be positive")
    images = samples(args.samples, args.samples_per_class)
    prompt = MISSIONS["forest"]["prompt"]
    if not prompt:
        raise ValueError("Empty prompt")
    if not (ROOT / "patrol").is_file():
        raise ValueError("Build patrol before benchmarking")
    out = ROOT / "results"
    out.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    report = out / "benchmark.json"
    evidence = out / f"benchmark-{stamp}.jsonl"
    with evidence.open("x", encoding="utf-8") as log:
        warmup = infer(args, prompt, images[0])
        log.write(json.dumps(dict(mode="warmup", **warmup), ensure_ascii=False) + "\n")
        if "content" not in warmup:
            raise RuntimeError(f"Warm-up failed: {warmup.get('error')} (see {evidence})")
        a, rows = measure(args, prompt, images, "A", log)
        b, _ = measure(args, prompt, images, "B", log)
        c, _ = measure(args, prompt, images, "C", log)
    groups = []
    for label in LABELS:
        group = [r for r in rows if r["label"] == label]
        groups.append({"label": label, "total": len(group), "valid": sum(r["valid"] for r in group),
                       "correct": sum(r["correct"] for r in group)})
    increase = None
    if a["p95_ms"] and c["p95_ms"] is not None:
        increase = round(100 * (c["p95_ms"] / a["p95_ms"] - 1), 2)
    total, valid = a["total"] + c["total"], a["valid"] + c["valid"]
    summary = {
        "type": "BENCH_AI", "total": a["total"], "valid": a["valid"], "correct": a["correct"],
        "groups": groups, "abc": [a, b, c], "p95_increase_pct": increase,
        "valid_pct_ac": round(100 * valid / total, 2),
        "p95_target_met": increase <= 20 if increase is not None else None,
        "valid_target_met": valid * 100 >= 99 * total,
        "model": args.model, "started_utc": stamp, "evidence": evidence.name,
        "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(),
        "unique_images": len({row["sha256"] for row in rows}),
        "scope": "Groups=A. Both normal and fog are no-fire responses for control images. "
                 "A/C: same order; valid latencies only. "
                 "B: simulation only, model idle but resident. RAM and CPU Linux-wide, VRAM GPU 0 peak "
                 "samples. schedule_ms: mean measured selection time per simulated 100k burst."
    }
    tmp = out / f".benchmark-{stamp}.tmp"
    tmp.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(report)
    print(f"{report} · {evidence}")
    return 0 if valid else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
