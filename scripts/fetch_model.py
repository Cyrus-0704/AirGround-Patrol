"""Download the official Qwen checkpoint into this project, checking every file."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import time

import requests

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "models" / "Qwen3.5-0.8B"
MODEL = "Qwen/Qwen3.5-0.8B"
BASE = "https://modelscope.cn"


def checksum(file):
    sha=hashlib.sha256()
    with file.open("rb") as src:
        for block in iter(lambda:src.read(1024*1024),b""):
            sha.update(block)
    return sha.hexdigest()


def download(entry):
    name = entry["Path"]
    if name != Path(name).name or not name.endswith((".json", ".safetensors", ".jinja", ".txt", "LICENSE")):
        return
    file = TARGET / name
    digest = entry["Sha256"].lower()
    if file.exists() and checksum(file) == digest:
        return
    partial = file.with_suffix(file.suffix + ".part")
    url = f"{BASE}/models/{MODEL}/resolve/master/{name}"
    for attempt in range(4):
        try:
            with requests.get(url, stream=True, timeout=(20, 90)) as response:
                response.raise_for_status()
                sha = hashlib.sha256()
                with partial.open("wb") as out:
                    for chunk in response.iter_content(1024 * 1024):
                        sha.update(chunk)
                        out.write(chunk)
                if sha.hexdigest() != digest:
                    raise ValueError(f"{name}: SHA256 mismatch")
                partial.replace(file)
                print("verified", name, entry["Size"], flush=True)
                return
        except (requests.RequestException, ValueError) as exc:
            print(name, type(exc).__name__, str(exc)[:90], flush=True)
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


if __name__ == "__main__":
    print(TARGET, flush=True)
    TARGET.mkdir(parents=True, exist_ok=True)
    listing = requests.get(f"{BASE}/api/v1/models/{MODEL}/repo/files",
                           params={"Revision": "master", "Recursive": "true"}, timeout=30)
    listing.raise_for_status()
    with ThreadPoolExecutor(4) as workers:
        list(workers.map(download, listing.json()["Data"]["Files"]))
