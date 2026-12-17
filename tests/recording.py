"""Read an AGPV2 recording, verify frame/result associations and optionally extract a complete interval."""
from collections import Counter
from pathlib import Path
import argparse
import base64
import json
import struct


def frames(file):
    if file.read(5) != b"AGPV2":
        raise ValueError("Invalid recording")
    while True:
        header = file.read(12)
        if not header:
            return
        t, source, size = struct.unpack(">III",header)
        if source not in (0, 1, 3) or not 0 < size <= 4*1024*1024:
            raise ValueError((source,size))
        data = file.read(size)
        if len(data)!=size:
            raise ValueError("Incomplete packet")
        yield t, source, data


def analyze(path, destination=None, start=0, duration=None):
    counts=Counter()
    packets=Counter()
    anchor={}
    pending={}
    last_id={}
    keys=Counter()
    unique=set()
    modes=Counter()
    results=Counter()
    first=last=None
    placements=set()
    errors=0
    unassigned=0
    max_gap=0
    mission_names=[]
    failures=set()
    completed=max_retried=0
    recovery=None
    resolutions=set()
    policies=set()
    with path.open('rb') as f:
        for t, source, data in frames(f):
            if t<start:
                continue
            if duration and t>start+duration:
                break
            if first is None:
                first=t
            if destination:
                destination.write(struct.pack(">III",t-start,source,len(data)))
                destination.write(data)
            last=t
            if source==0:
                length=struct.unpack(">I",data[:4])[0]
                assert 0<length<=4096
                h=json.loads(data[4:4+length])
                frame=data[4+length:]
                assert h["payload_len"]==len(frame)
                assert frame.startswith((b"\0\0\1",b"\0\0\0\1"))
                assert h["codec"].lower().startswith("avc1")
                channel=h["uav_id"]
                run=h["run_id"]
                assert 1 <= channel <= 31
                resolutions.add((h["width"],h["height"]))
                identity=(run,channel)
                if identity not in last_id:
                    assert h["keyframe"],"extraction must start at an IDR"
                else:
                    assert h["frame_id"]==last_id[identity]+1 or h["keyframe"]
                last_id[identity]=h["frame_id"]
                counts[channel]+=1
                if h["keyframe"]:
                    keys[channel]+=1
                    pending[run,channel,h["frame_id"]]=(h["timestamp"],h["position"])
                continue
            m=json.loads(data)
            kind=m["type"]
            packets[kind]+=1
            if kind=="TELEMETRY":
                key=m["run_id"]
                if key in anchor:
                    max_gap=max(max_gap,t-anchor[key])
                anchor[key]=t
                modes.update(u["mode"] for u in m["uavs"]+m.get("rovers",[]))
            elif kind=="WORLD":
                mission_names.append(m["mission"])
            elif kind=="CLUSTER":
                assert m["running"]+m["idle"]+m["failed"]==m["total"]==10000
                if m["failed"]: failures.add(m["failed"])
                max_retried=max(max_retried,m["retried"])
                completed=max(completed,m["completed"])
                if m["retried"] and not m["recovering"]:
                    recovery=m["recovery_ms"]
                policies.update((r["size"],r["scheduler"]) for r in m["benchmarks"])
            elif kind=="PLACEMENT":
                placements.add(m["task_id"])
            elif kind=="AI":
                key=(m["run_id"],m["id"],m["frame_id"])
                assert key not in unique, f"Duplicate AI result: {key}"
                unique.add(key)
                assert pending[key]==(m["timestamp"],m["position"]),key
                image=base64.b64decode(m["image"],validate=True)
                assert image[:2]==b"\xff\xd8" and image[-2:]==b"\xff\xd9"
                if m.get("error"): errors+=1
                if m.get("route")!="filtered" and m["task_id"] not in placements: unassigned+=1
                results[m["event"]]+=1
    assert counts and first is not None and last is not None
    return {"duration_ms":last-first,"video_frames":dict(counts),"keyframes":dict(keys),
            "resolutions":sorted(resolutions),"messages":dict(packets),"runs":list(anchor),
            "missions":mission_names,"aircraft_modes":dict(modes),"max_telemetry_gap_ms":max_gap,
            "matched_ai_frames":len(unique),"failed_ai":errors,"events":dict(results),
            "ai_without_shadow":unassigned,"failure_sizes":sorted(failures),
            "max_retried":max_retried,"recovery_ms":recovery,"max_completed":completed,
            "policy_scale_pairs":len(policies)}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file",type=Path)
    parser.add_argument("--extract",type=Path)
    parser.add_argument("--start",type=int,default=0,help="Start offset in milliseconds, at a WORLD record")
    parser.add_argument("--duration",type=int,help="Milliseconds to extract")
    parser.add_argument("--report",type=Path)
    args=parser.parse_args()
    if args.extract:
        with args.extract.open("xb") as output:
            output.write(b"AGPV2")
            stats=analyze(args.file,output,args.start,args.duration)
        assert stats==analyze(args.extract)
    else:
        stats=analyze(args.file,None,args.start,args.duration)
    result=json.dumps(stats,indent=2)
    if args.report:args.report.write_text(result+"\n",encoding="utf-8")
    print(result)
