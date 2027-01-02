"""Run the INT8 image classifier on CPU. Only pixels and the mission reach the screen."""
import base64
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

# Scores are ranking signals from this simulator, not calibrated probabilities.
# Keep the threshold low, especially when searching for people.
THRESHOLD = {"forest": .003, "power": .10, "slide": .03, "wildlife": .01, "rescue": .001}
MOBILE = {"wildlife", "rescue"}


@lru_cache(maxsize=4)
def sampling_grid(width, height):
    # Preserve the field of view, allocating more pixels to the gimbal centre.
    p = (np.arange(224, dtype=np.float32) + .5) / 112 - 1
    return np.meshgrid((p * (.32 + .68*p*p) + 1) * width * .5 - .5,
                       (p * (.57 + .43*p*p) + 1) * height * .5 - .5)


def tensor(photo, mission):
    if mission in MOBILE:
        grid = sampling_grid(photo.shape[1], photo.shape[0])
        image = cv2.remap(photo, *grid, interpolation=cv2.INTER_LINEAR)
    else:
        image = cv2.resize(photo, (224, 224), interpolation=cv2.INTER_AREA)
    return image[:, :, ::-1].transpose(2, 0, 1)[None] / np.float32(255)


class Screen:
    def __init__(self):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(Path(__file__).with_name("patrol-int8.onnx")),
                                            opts, providers=["CPUExecutionProvider"])
        meta = self.session.get_modelmeta().custom_metadata_map
        self.heads = {}
        start = 0
        for mission, labels in json.loads(meta["classes"]).items():
            self.heads[mission] = start, labels
            start += len(labels)

    def predict(self, mission, jpeg):
        start, labels = self.heads[mission]
        photo = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if photo is None or photo.shape[1] > 640 or photo.shape[0] > 1080:
            raise ValueError("Invalid JPEG")
        rgb = tensor(photo, mission)
        logits = self.session.run(None, {"image": rgb})[0][0, start:start + len(labels)]
        scores = np.exp(logits - logits.max())
        risk = float(scores[1:].sum() / scores.sum())
        if not np.isfinite(risk):
            raise ValueError("Invalid score")
        return dict(mission=mission, label=labels[int(scores.argmax())], score=round(risk, 6),
                    candidate=risk >= THRESHOLD[mission])


class Handler(BaseHTTPRequestHandler):
    timeout = 2

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/screen":
            return self.send_error(404)
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= 4 * 1024 * 1024:
                return self.send_error(413)
            body = json.loads(self.rfile.read(n))
            result = self.server.screen.predict(body["mission"], base64.b64decode(body["image"], validate=True))
            data = json.dumps(result).encode()
        except (ValueError, KeyError, TypeError, cv2.error):
            return self.send_error(400)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    cv2.setNumThreads(1)
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.screen = Screen()
        print(f"http://127.0.0.1:{server.server_port}/screen", flush=True)
        server.serve_forever()
