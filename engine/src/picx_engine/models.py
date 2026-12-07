"""ONNX model wrappers: CLIP image embeddings, aesthetic score, faces and eye openness."""

import math
import os
from dataclasses import dataclass
from importlib import resources
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

from . import MODEL_FILES
from .imaging import resize, sharpness

CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], np.float32)

# MediaPipe kLandmarksSubsetIdxs (face_blendshapes_graph.cc): the 146 mesh points the blendshape model reads.
SUBSET_146 = [
    0, 1, 4, 5, 6, 7, 8, 10, 13, 14, 17, 21, 33, 37, 39, 40, 46, 52, 53, 54, 55, 58, 61, 63, 65, 66, 67, 70, 78, 80,
    81, 82, 84, 87, 88, 91, 93, 95, 103, 105, 107, 109, 127, 132, 133, 136, 144, 145, 146, 148, 149, 150, 152, 153,
    154, 155, 157, 158, 159, 160, 161, 162, 163, 168, 172, 173, 176, 178, 181, 185, 191, 195, 197, 234, 246, 249, 251,
    263, 267, 269, 270, 276, 282, 283, 284, 285, 288, 291, 293, 295, 296, 297, 300, 308, 310, 311, 312, 314, 317, 318,
    321, 323, 324, 332, 334, 336, 338, 356, 361, 362, 365, 373, 374, 375, 377, 378, 379, 380, 381, 382, 384, 385, 386,
    387, 388, 389, 390, 397, 398, 400, 402, 405, 409, 415, 454, 466, 468, 469, 470, 471, 472, 473, 474, 475, 476, 477,
]
BLINK_LEFT, BLINK_RIGHT = 9, 10

FACE_SCORE_MIN = 0.7
FACE_MIN_REL_WIDTH = 0.02
MAX_FACES = 8
YUNET_SIZE = 640
NMS_IOU = 0.3
CROP_SCALE = 1.5
MESH_SIZE = 256


@dataclass(frozen=True)
class Face:
    box: tuple[float, float, float, float]
    score: float
    eyes_open: float | None
    sharpness: float


def eyes_from_blendshapes(b: np.ndarray) -> float:
    """Eye openness in [0, 1] from MediaPipe blendshape scores (1 = wide open)."""
    return float(1.0 - (b[BLINK_LEFT] + b[BLINK_RIGHT]) / 2.0)


def _session(path: Path) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
    opts.log_severity_level = 3
    return ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])


class Models:
    """Loads models lazily; drop the instance to release them."""

    def __init__(self, models_dir: str):
        self.dir = Path(models_dir)
        self._clip = self._mesh = self._blend = None
        self._yunet = None
        with resources.files("picx_engine").joinpath("data/prompts.npz").open("rb") as f:
            p = np.load(f)
            self._pos, self._neg = p["aesthetic_pos"], p["aesthetic_neg"]

    def preload(self) -> None:
        """Load every model now; raises if any file is missing or unusable."""
        self._clip = _session(self.dir / MODEL_FILES["clip"])
        self._yunet = _session(self.dir / MODEL_FILES["yunet"])
        self._mesh = _session(self.dir / MODEL_FILES["landmarks"])
        self._blend = _session(self.dir / MODEL_FILES["blendshapes"])

    # --- CLIP -------------------------------------------------------------
    def embed(self, img: np.ndarray) -> np.ndarray:
        if self._clip is None:
            self._clip = _session(self.dir / MODEL_FILES["clip"])
        h, w = img.shape[:2]
        s = 224 / min(h, w)
        r = resize(img, max(224, round(w * s)), max(224, round(h * s)), Image.Resampling.BICUBIC)
        y, x = (r.shape[0] - 224) // 2, (r.shape[1] - 224) // 2
        rgb = r[y : y + 224, x : x + 224].astype(np.float32) / 255.0
        x_in = ((rgb - CLIP_MEAN) / CLIP_STD).transpose(2, 0, 1)[None]
        e = self._clip.run(None, {"pixel_values": x_in})[0][0].astype(np.float32)
        return e / np.linalg.norm(e)

    def aesthetic(self, emb: np.ndarray) -> float:
        logits = 100.0 * np.array([float((self._pos @ emb).max()), float((self._neg @ emb).max())])
        p = np.exp(logits - logits.max())
        return float(p[0] / p.sum())

    # --- Faces ------------------------------------------------------------
    def detect(self, img: np.ndarray) -> np.ndarray:
        """Faces, biggest first (at most MAX_FACES): rows of x, y, w, h, 5×(lx, ly), score, in image pixels."""
        h, w = img.shape[:2]
        s = YUNET_SIZE / max(h, w)
        nw, nh = max(1, round(w * s)), max(1, round(h * s))
        canvas = np.zeros((YUNET_SIZE, YUNET_SIZE, 3), np.float32)
        canvas[:nh, :nw] = resize(img, nw, nh)
        if self._yunet is None:
            self._yunet = _session(self.dir / MODEL_FILES["yunet"])
        x_in = canvas[..., ::-1].transpose(2, 0, 1)[None].copy()  # YuNet expects BGR 0..255
        names = [o.name for o in self._yunet.get_outputs()]
        out = dict(zip(names, self._yunet.run(None, {self._yunet.get_inputs()[0].name: x_in})))
        dets = decode_yunet(out, FACE_SCORE_MIN)
        if not len(dets):
            return dets
        dets = dets[nms(dets[:, :4], dets[:, 14], NMS_IOU)]
        dets[:, :14] /= s
        dets = dets[dets[:, 2] >= FACE_MIN_REL_WIDTH * w]
        return dets[np.argsort(-(dets[:, 2] * dets[:, 3]), kind="stable")][:MAX_FACES]

    def faces(self, img: np.ndarray) -> list[Face]:
        return [self._face(img, d, 1.0) for d in self.detect(img)]

    def _face(self, img: np.ndarray, d: np.ndarray, s: float) -> Face:
        x, y, fw, fh = (float(v) / s for v in d[:4])
        le, re_ = d[4:6] / s, d[6:8] / s
        cx, cy = x + fw / 2, y + fh / 2
        theta = math.atan2(float(re_[1] - le[1]), float(re_[0] - le[0]))
        k = max(fw, fh) * CROP_SCALE / MESH_SIZE
        a, b = k * math.cos(theta), -k * math.sin(theta)
        dd, e = k * math.sin(theta), k * math.cos(theta)
        half = MESH_SIZE / 2
        coeffs = (a, b, cx - a * half - b * half, dd, e, cy - dd * half - e * half)
        crop = np.asarray(
            Image.fromarray(img).transform((MESH_SIZE, MESH_SIZE), Image.Transform.AFFINE, coeffs, Image.Resampling.BILINEAR)
        )
        return Face((x, y, fw, fh), float(d[14]), self._eyes(crop), sharpness(crop))

    def _eyes(self, crop: np.ndarray) -> float | None:
        if self._mesh is None:
            self._mesh = _session(self.dir / MODEL_FILES["landmarks"])
            self._blend = _session(self.dir / MODEL_FILES["blendshapes"])
        x_in = (crop.astype(np.float32) / 255.0)[None]
        lm, presence, _ = self._mesh.run(None, {self._mesh.get_inputs()[0].name: x_in})
        if 1.0 / (1.0 + math.exp(-float(presence.ravel()[0]))) < 0.5:
            return None
        pts = lm.reshape(478, 3)[SUBSET_146, :2][None].astype(np.float32)
        b = self._blend.run(None, {self._blend.get_inputs()[0].name: pts})[0]
        return eyes_from_blendshapes(np.asarray(b).ravel())


def decode_yunet(out: dict[str, np.ndarray], score_min: float) -> np.ndarray:
    """Decode YuNet (2023mar) raw outputs into [N, 15] rows: x, y, w, h, 5×(lx, ly), score.

    Mirrors OpenCV's FaceDetectorYN post-processing for a 640×640 input.
    """
    rows = []
    for stride in (8, 16, 32):
        cols = YUNET_SIZE // stride
        cls = np.clip(out[f"cls_{stride}"][0, :, 0], 0, 1)
        obj = np.clip(out[f"obj_{stride}"][0, :, 0], 0, 1)
        score = np.sqrt(cls * obj)
        keep = np.flatnonzero(score >= score_min)
        if not len(keep):
            continue
        r, c = (keep // cols).astype(np.float32), (keep % cols).astype(np.float32)
        bb = out[f"bbox_{stride}"][0, keep]
        cx, cy = (c + bb[:, 0]) * stride, (r + bb[:, 1]) * stride
        w, h = np.exp(bb[:, 2]) * stride, np.exp(bb[:, 3]) * stride
        kp = out[f"kps_{stride}"][0, keep].reshape(-1, 5, 2)
        lx = (kp[:, :, 0] + c[:, None]) * stride
        ly = (kp[:, :, 1] + r[:, None]) * stride
        lm = np.stack([lx, ly], axis=2).reshape(-1, 10)
        rows.append(np.concatenate([np.stack([cx - w / 2, cy - h / 2, w, h], 1), lm, score[keep, None]], 1))
    return np.concatenate(rows).astype(np.float32) if rows else np.zeros((0, 15), np.float32)


def nms(boxes: np.ndarray, scores: np.ndarray, iou_max: float) -> list[int]:
    """Greedy non-maximum suppression on [x, y, w, h] boxes; returns kept indices."""
    order = list(np.argsort(-scores))
    keep: list[int] = []
    x1, y1 = boxes[:, 0], boxes[:, 1]
    x2, y2 = x1 + boxes[:, 2], y1 + boxes[:, 3]
    area = boxes[:, 2] * boxes[:, 3]
    while order:
        i = order.pop(0)
        keep.append(int(i))
        rest = np.array(order, dtype=int)
        if not len(rest):
            break
        iw = np.clip(np.minimum(x2[i], x2[rest]) - np.maximum(x1[i], x1[rest]), 0, None)
        ih = np.clip(np.minimum(y2[i], y2[rest]) - np.maximum(y1[i], y1[rest]), 0, None)
        inter = iw * ih
        iou = inter / (area[i] + area[rest] - inter + 1e-9)
        order = [int(j) for j, v in zip(rest, iou) if v <= iou_max]
    return keep
