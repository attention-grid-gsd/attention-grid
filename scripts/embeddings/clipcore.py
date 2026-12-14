"""Shared CLIP helpers for embed.py and ../segments/segment.py.

Model: open_clip ViT-B-32 with the original OpenAI weights. Every vector is L2-normalized.
On-disk format (read by src/embeddings.js):
  <name>.json  metadata with "dim", "scale", "dtype": "int8" and the ordered rows
  vectors.bin  rows × dim int8 values, row-major; value = round(x * scale), so x ≈ value / scale
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

MODEL_NAME = "ViT-B-32"
PRETRAINED = "openai"
MODEL_TAG = "open_clip ViT-B-32 openai"
DIM = 512

REPO = Path(__file__).resolve().parents[2]
PUBLIC = REPO / "public"

_model = None


def device() -> str:
    import torch
    return "cuda" if torch.cuda.is_available() else "cpu"


def load_model():
    """Loads the model once (downloads ~350 MB the first time)."""
    global _model
    if _model is None:
        import open_clip
        import torch
        model, _, preprocess = open_clip.create_model_and_transforms(MODEL_NAME, pretrained=PRETRAINED)
        model = model.to(device()).eval()
        _model = (model, preprocess, torch)
    return _model


def embed_pil(images, batch_size: int = 64) -> np.ndarray:
    """PIL images → (n, 512) float32, L2-normalized."""
    model, preprocess, torch = load_model()
    dev = device()
    out = []
    for i in range(0, len(images), batch_size):
        batch = torch.stack([preprocess(im.convert("RGB")) for im in images[i:i + batch_size]]).to(dev)
        with torch.no_grad(), torch.autocast(dev, enabled=dev == "cuda"):
            f = model.encode_image(batch).float()
        f = f / f.norm(dim=-1, keepdim=True)
        out.append(f.cpu().numpy().astype(np.float32))
    return np.concatenate(out) if out else np.zeros((0, DIM), np.float32)


def quantize(vectors: np.ndarray) -> tuple[np.ndarray, float]:
    """One global scale for the whole file, so the browser needs a single number."""
    m = float(np.abs(vectors).max()) if vectors.size else 1.0
    scale = 127.0 / max(m, 1e-6)
    q = np.clip(np.rint(vectors * scale), -127, 127).astype(np.int8)
    return q, scale


def dequantize(q: np.ndarray, scale: float) -> np.ndarray:
    v = q.astype(np.float32) / scale
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


def read_bin(path: Path, rows: int, dim: int = DIM) -> np.ndarray | None:
    if not path.exists() or path.stat().st_size != rows * dim:
        return None
    return np.fromfile(path, dtype=np.int8).reshape(rows, dim)


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
