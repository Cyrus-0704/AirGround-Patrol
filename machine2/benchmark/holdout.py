"""Evaluate the locked forest prompt on different distances, elevations and times."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from benchmark import ROOT, MISSIONS, infer, samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://127.0.0.1:8000/v1/chat/completions")
    parser.add_argument("--model", default="Qwen/Qwen3.5-0.8B")
    args = parser.parse_args()
    out = ROOT / "results"
    out.mkdir(exist_ok=True)
    control = samples(ROOT / "tests/samples/forest", 12)
    images = samples(ROOT / "tests/holdout/forest", 6)
    if len({image for _, _, image in images+control}) != 90:
        raise ValueError("Duplicate image in reference and holdout sets")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    prompt = MISSIONS["forest"]["prompt"]
    with ThreadPoolExecutor(3) as pool:
        rows = list(pool.map(lambda frame: infer(args, prompt, frame), images))
    evidence = out / ("holdout-"+stamp+".jsonl")
    with evidence.open("x", encoding="utf-8") as log:
        for r in rows:
            log.write(json.dumps(r, ensure_ascii=False)+"\n")
    report = {"mission":"forest","total":len(rows),"valid":sum(r["valid"] for r in rows),
              "correct":sum(r["correct"] for r in rows),"evidence":evidence.name,
              "normal_flagged":sum(r["event"] in ("smoke","fire","both") and r["expected"]=="normal" for r in rows),
              "incident_detected":sum(r["expected"]!="normal" and r["event"] in ("smoke","fire","both") for r in rows),
              "scope":"30 newly rendered viewpoints, same terrain. Fog and clear treated as no smoke or fire."}
    (out/"holdout.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(report)


if __name__ == "__main__":
    main()
