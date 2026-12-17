"""Loopback OpenAI-compatible transport for Transformers, including Windows GPU via WSL interop."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys


def serve(infer):
    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, obj):
            data = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            self.respond(200 if self.path in ("/health", "/v1/models") else 404,
                         {"data": [{"id": "Qwen/Qwen3.5-0.8B"}]})

        def do_POST(self):
            if self.path != "/v1/chat/completions":
                return self.respond(404, {})
            try:
                size = int(self.headers.get("Content-Length", -1))
                if not 0 < size < 4 * 1024 * 1024:
                    return self.respond(413, {})
                result = infer(json.loads(self.rfile.read(size)))
            except Exception as exc:
                print(str(exc)[:200], file=sys.stderr)
                return self.respond(400, {"error": type(exc).__name__})
            self.respond(502 if "error" in result else 200, result)

    with HTTPServer(("127.0.0.1", 8000), Handler) as httpd:
        httpd.serve_forever()


if __name__ == "__main__":
    # WSL2 NAT can keep both the Linux API and GPU worker strictly local.
    def windows_path(path):
        return subprocess.check_output(["wslpath", "-w", str(path)], text=True).strip()

    root = Path(__file__).resolve().parents[2]
    env = os.environ.copy()
    paths = {"HF_HOME": ".work/hf", "TMP": ".work", "TEMP": ".work",
             "CUDA_CACHE_PATH": ".work/cuda", "TORCH_HOME": ".work/torch",
             "PYTHONPATH": ".deps/py"}
    for name, directory in paths.items():
        env[name] = windows_path(root / directory)
    env["WSLENV"] = ":".join(paths) + ":" + env.get("WSLENV", "")
    with subprocess.Popen([sys.argv[1], "-B", "-X", "utf8",
                           windows_path(Path(__file__).with_name("model.py")), "--stdio"],
                          env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        if not json.loads(proc.stdout.readline() or b"{}").get("ready"):
            raise RuntimeError("Model failed to load")

        def run(body):
            proc.stdin.write(json.dumps(body).encode() + b"\n")
            proc.stdin.flush()
            return json.loads(proc.stdout.readline())
        try:
            serve(run)
        finally:
            proc.stdin.close()
