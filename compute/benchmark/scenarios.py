"""Paired sweeps of the same view with and without terrain / pylon damage."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from benchmark import ROOT, MISSIONS, infer


def evaluate(item):
    mission, label, target, i = item
    name = f"{i:02d}.jpg"
    frame = (ROOT / "tests/samples" / mission / label / name).read_bytes()
    row = infer(args, MISSIONS[mission]["prompt"], (label, name, frame), mission)
    row.update(expected=target, correct=row["event"] == target, mission=mission,
               development=i <= 4)
    return row


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://127.0.0.1:8000/v1/chat/completions")
    parser.add_argument("--model", default="Qwen/Qwen3.5-0.8B")
    args = parser.parse_args()
    jobs = [(mission, label, target, i)
            for mission, labels in [("power", [("normal","upright"),("tower","tilted")]),
                                    ("slide", [("normal","normal"),("blocked","landslide")])]
            for i in range(1,13) for label, target in labels]
    output = ROOT / "results"
    output.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    with ThreadPoolExecutor(3) as pool:
        rows = list(pool.map(evaluate, jobs))
    groups = []
    for mission in ("power","slide"):
        for dev in (True,False):
            selected = [r for r in rows if r["mission"] == mission and r["development"] == dev]
            summary = {"mission":mission,"development":dev, "total":len(selected),
                       "valid":sum(r["valid"] for r in selected),"correct":sum(r["correct"] for r in selected),
                       "normal_flagged":sum(r["event"] in ("tilted","landslide") and r["label"] == "normal" for r in selected),
                       "incident_detected":sum(r["correct"] and r["label"] != "normal" for r in selected)}
            groups.append(summary)
            print(summary, flush=True)
    evidence = output / ("scenarios-" + stamp + ".jsonl")
    evidence.write_text("".join(json.dumps(row,ensure_ascii=False)+"\n" for row in rows), encoding="utf-8")
    (output/"scenarios.json").write_text(json.dumps({"groups":groups,"evidence":evidence.name,
        "model":args.model,"started":stamp,
        "scope":"Rendered pairs. Views 01-04 used during prompt development. Views 05-12 evaluation only. "
                "Expected states are scene settings. Some orientations obscure the tilt."},indent=2)+"\n",encoding="utf-8")
