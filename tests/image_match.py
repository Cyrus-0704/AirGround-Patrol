"""Independently decode the exact recorded H.264 keyframes and compare them with model JPEGs."""
import argparse
import base64
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
from recording import frames

ROOT = Path(__file__).resolve().parents[1]
PIXELS = 640 * 360


def gray_frame(codec, data):
    result = subprocess.run(["ffmpeg","-nostdin","-hide_banner","-loglevel","error",
                             "-threads","1","-f",codec,"-i","pipe:0","-frames:v","1",
                             "-vf","scale=640:360:flags=bilinear","-pix_fmt","gray","-f","rawvideo","pipe:1"],
                            input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=12,check=True)
    if len(result.stdout) != PIXELS:
        raise ValueError("Invalid raster size")
    return result.stdout


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording",type=Path,nargs="?",default=ROOT/"recordings/demo-v12.agp")
    parser.add_argument("--report",type=Path)
    args=parser.parse_args()
    keyframes={}
    comparisons=[]
    with args.recording.open("rb") as f:
        for t,source,payload in frames(f):
            if source==0:
                n=struct.unpack(">I",payload[:4])[0]
                h=json.loads(payload[4:4+n])
                if h["keyframe"]:
                    keyframes[h["run_id"],h["uav_id"],h["frame_id"]]=(t,payload[4+n:])
            elif source==3:
                j=json.loads(payload)
                if j["type"]!="AI":
                    continue
                key=(j["run_id"],j["id"],j["frame_id"])
                sampled,h264=keyframes.pop(key)
                jpeg=base64.b64decode(j["image"],validate=True)
                raw=gray_frame("h264",h264)
                submitted=gray_frame("mjpeg",jpeg)
                diff=[abs(a-b) for a,b in zip(raw,submitted)]
                mse=sum(d*d for d in diff)/PIXELS
                comparisons.append({"task":j["task_id"],"at_ms":sampled,
                  "mae":round(sum(diff)/PIXELS,4),"rmse":round(math.sqrt(mse),4),
                  "jpeg_sha256":hashlib.sha256(jpeg).hexdigest()})
    if not comparisons:
        raise ValueError("Recording has no associated model frames")
    stats={"frames":len(comparisons),"width":640,"height":360,
           "unit":"8-bit gray, decoded with ffmpeg bilinear scale",
           "mean_mae":round(sum(r["mae"] for r in comparisons)/len(comparisons),4),
           "worst_mae":max(r["mae"] for r in comparisons),
           "worst_rmse":max(r["rmse"] for r in comparisons)}
    print(json.dumps(stats))
    if args.report:
        args.report.write_text(json.dumps({**stats,"details":comparisons},indent=2)+"\n",encoding="utf-8")


if __name__=="__main__":
    main()
