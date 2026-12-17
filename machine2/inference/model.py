"""Local Transformers fallback. Only the submitted JPEG and the prompt reach the VLM."""
import argparse
import base64
import io
import json
from pathlib import Path
import sys

from PIL import Image
import torch
from transformers import AutoModelForImageTextToText, AutoProcessor

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument("--model", default=str(ROOT / "models" / "Qwen3.5-0.8B"))
parser.add_argument("--stdio", action="store_true")
args = parser.parse_args()
device = "cuda" if torch.cuda.is_available() else "cpu"
processor = AutoProcessor.from_pretrained(args.model, local_files_only=True)
model = AutoModelForImageTextToText.from_pretrained(
    args.model, local_files_only=True, dtype=torch.float16 if device == "cuda" else torch.float32,
    device_map=device).eval()
print("Ready:", args.model, device, file=sys.stderr, flush=True)


def infer(body):
    content = body["messages"][-1]["content"]
    prompt = next(item["text"] for item in content if item["type"] == "text")
    url = next(item["image_url"]["url"] for item in content if item["type"] == "image_url")
    if not url.startswith("data:image/jpeg;base64,"):
        raise ValueError("JPEG data URI required")
    image = Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1], validate=True)))
    if image.width > 2048 or image.height > 2048:
        raise ValueError("Image dimensions exceed limit")
    image = image.convert("RGB")
    image.thumbnail((640, 640))
    messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}]
    template = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True,
                                              enable_thinking=False)
    inputs = processor(text=[template], images=[image], return_tensors="pt").to(device)
    if inputs.input_ids.shape[1] > 3840:
        raise ValueError("Prompt too long")
    # Keep the fallback on the same closed set as vLLM, including the closing brace.
    props = body["response_format"]["json_schema"]["schema"]["properties"]
    if "description" in props:
        with torch.inference_mode():
            output = model.generate(**inputs, max_new_tokens=56, do_sample=False)
        text = processor.decode(output[0, inputs.input_ids.shape[1]:], skip_special_tokens=True)
        return {"choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}]}
    events = props["event"]["enum"]
    tokenizer = processor.tokenizer
    prefix = inputs.input_ids.shape[1]
    allowed = {}
    for event in events:
        ids = tokenizer.encode(json.dumps({"event": event}, separators=(",", ":")), add_special_tokens=False)
        for i, token in enumerate(ids + [tokenizer.eos_token_id]):
            allowed.setdefault(tuple(ids[:i]), set()).add(token)

    def valid_tokens(_, seq):
        return list(allowed[tuple(seq[prefix:].tolist())])

    with torch.inference_mode():
        output = model.generate(**inputs, max_new_tokens=min(24, int(body.get("max_tokens", 24))),
                                do_sample=False, prefix_allowed_tokens_fn=valid_tokens)
    text = processor.decode(output[0, prefix:], skip_special_tokens=True)
    return {"choices": [{"message": {"role": "assistant", "content": text}}],
            "usage": {"completion_tokens": output.shape[1] - prefix}}


if args.stdio:
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin.buffer:
        try:
            result = infer(json.loads(line))
        except Exception as exc:
            print(str(exc)[:240], file=sys.stderr, flush=True)
            result = {"error": type(exc).__name__}
        print(json.dumps(result), flush=True)
else:
    from server import serve
    serve(infer)
