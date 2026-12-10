"""Recognizing faces: a vector per face, close together for the same person."""

from pathlib import Path
from typing import NamedTuple

import numpy as np
from PIL import Image

from .imaging import sharpness

FACE_MODEL = "sface.onnx"
FACE_VERSION = 1
SIZE = 112
# Where the eyes, nose and mouth corners of a face go in the 112×112 crop (ArcFace's template, which SFace expects).
TEMPLATE = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float64
)
# A face clear enough to tell who it is.
CLEAR_WIDTH = 60  # pixels
CLEAR_SCORE = 0.8
CLEAR_SHARPNESS = 4.0
CLEAR_TURN = 0.3  # how far the nose is off the middle of the eyes, in eye distances


class FacesUnavailable(Exception):
    """The face models are missing or unusable: People is off, everything else works."""


class FoundFace(NamedTuple):
    box: tuple[float, float, float, float]  # x, y, width, height; 0–1 of the image
    quality: float
    clear: bool
    vec: np.ndarray


def align(img: np.ndarray, points: np.ndarray) -> np.ndarray:
    """The face turned upright and cropped, from its five points (eyes, nose, mouth corners)."""
    # Least-squares rotation + scale + shift taking the points to the template: u = ax − by + c, v = bx + ay + d
    x, y = points[:, 0].astype(np.float64), points[:, 1].astype(np.float64)
    one, zero = np.ones(5), np.zeros(5)
    m = np.concatenate([np.stack([x, -y, one, zero], 1), np.stack([y, x, zero, one], 1)])
    a, b, c, d = np.linalg.lstsq(m, np.concatenate([TEMPLATE[:, 0], TEMPLATE[:, 1]]), rcond=None)[0]
    inv = np.linalg.inv(np.array([[a, -b, c], [b, a, d], [0, 0, 1]]))
    # PIL samples pixel centers (+0.5); the points are in pixel-corner units
    shift = np.array([[1, 0, -0.5], [0, 1, -0.5], [0, 0, 1]])
    k = np.linalg.inv(shift) @ inv @ shift
    return np.asarray(
        Image.fromarray(img).transform((SIZE, SIZE), Image.Transform.AFFINE, tuple(k[:2].ravel()), Image.Resampling.BILINEAR)
    )


def _turn(points: np.ndarray) -> float:
    r, left, nose = points[0], points[1], points[2]
    eyes = left - r
    dist = float(np.hypot(*eyes)) or 1.0
    return abs(float((nose - (r + left) / 2) @ (eyes / dist))) / dist


class FaceReader:
    """Loads on first use; drop it to release the models."""

    def __init__(self, models_dir: str):
        self.dir = models_dir
        self._models = self._sess = None

    def _load(self) -> None:
        if self._sess is not None:
            return
        try:
            from .models import MODEL_FILES, Models, _session

            if not (Path(self.dir) / MODEL_FILES["yunet"]).exists():
                raise FileNotFoundError(MODEL_FILES["yunet"])
            self._models = Models(self.dir)
            self._sess = _session(Path(self.dir) / FACE_MODEL)
        except Exception as e:  # noqa: BLE001
            self._models = self._sess = None
            raise FacesUnavailable(f"{type(e).__name__}: {e}") from e

    def read(self, img: np.ndarray) -> list[FoundFace]:
        self._load()
        h, w = img.shape[:2]
        out = []
        for d in self._models.detect(img):
            points = d[4:14].reshape(5, 2)
            crop = align(img, points)
            v = self._sess.run(None, {"data": crop.astype(np.float32).transpose(2, 0, 1)[None]})[0].ravel()
            sharp, turn, score, width = sharpness(crop), _turn(points), float(d[14]), float(d[2])
            out.append(FoundFace(
                box=(float(d[0]) / w, float(d[1]) / h, float(d[2]) / w, float(d[3]) / h),
                quality=score * min(1.0, width / 160) * max(0.1, 1 - turn) * min(1.0, sharp / 7),
                clear=width >= CLEAR_WIDTH and score >= CLEAR_SCORE and sharp >= CLEAR_SHARPNESS and turn <= CLEAR_TURN,
                vec=v / np.linalg.norm(v),
            ))
        return out


def face_spots(photo: str, models) -> list[dict]:
    """Where the faces of a photo are, upright as it is shown (EXIF orientation applied), biggest first, at most 8:
    each a box (x, y, width, height) and five points (the face's right eye, left eye, nose, right and left mouth
    corners), all 0–1 of the picture. For placing accessories."""
    from PIL import ImageOps

    with Image.open(photo) as im:
        img = np.asarray(ImageOps.exif_transpose(im).convert("RGB"))
    h, w = img.shape[:2]
    return [
        {
            "box": [float(d[0]) / w, float(d[1]) / h, float(d[2]) / w, float(d[3]) / h],
            "points": [[float(d[4 + 2 * i]) / w, float(d[5 + 2 * i]) / h] for i in range(5)],
        }
        for d in models.detect(img)[:8]
    ]
