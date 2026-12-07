"""Image loading and cheap per-image signals (Pillow + numpy; arrays are RGB uint8)."""

import numpy as np
from PIL import Image, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 200_000_000


def load_preview(path: str) -> np.ndarray | None:
    """Decode a preview JPEG as an RGB uint8 array; None on any failure."""
    try:
        with Image.open(path) as im:
            return np.asarray(im.convert("RGB"))
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
        return None


def to_gray(img: np.ndarray) -> np.ndarray:
    if img.ndim == 2:
        return img.astype(np.float32)
    return img[..., :3].astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)


def resize(img: np.ndarray, w: int, h: int, method: int = Image.Resampling.BOX) -> np.ndarray:
    if img.dtype != np.uint8:
        im = Image.fromarray(img.astype(np.float32), mode="F")
        return np.asarray(im.resize((w, h), method))
    return np.asarray(Image.fromarray(img).resize((w, h), method))


def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n)[:, None]
    i = np.arange(n)[None, :]
    m = np.sqrt(2.0 / n) * np.cos(np.pi * (2 * i + 1) * k / (2 * n))
    m[0] /= np.sqrt(2.0)
    return m.astype(np.float32)


_DCT32 = _dct_matrix(32)


def phash(img: np.ndarray) -> int:
    """64-bit DCT perceptual hash, returned as a signed int64 (SQLite INTEGER)."""
    g = resize(to_gray(img), 32, 32)
    d = (_DCT32 @ g @ _DCT32.T)[:8, :8].flatten()
    bits = d > np.median(d[1:])
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return value - (1 << 64) if value >= (1 << 63) else value


def hamming(a: int, b: int) -> int:
    return ((a ^ b) & 0xFFFFFFFFFFFFFFFF).bit_count()


def sharpness(img: np.ndarray) -> float:
    """log1p of the variance of the Laplacian, on an image scaled to at most 1024 px."""
    g = to_gray(img)
    h, w = g.shape[:2]
    s = 1024 / max(h, w)
    if s < 1:
        g = resize(g, round(w * s), round(h * s))
    lap = g[1:-1, :-2] + g[1:-1, 2:] + g[:-2, 1:-1] + g[2:, 1:-1] - 4.0 * g[1:-1, 1:-1]
    return float(np.log1p(lap.var())) if lap.size else 0.0


def exposure(img: np.ndarray) -> float:
    """1.0 for a well exposed frame; low for crushed shadows, blown highlights or very dark/bright frames."""
    y = to_gray(img) / 255.0
    clipped = float((y <= 0.02).mean() + (y >= 0.98).mean())
    clip_score = 1.0 - min(1.0, 2.0 * clipped)
    balance = 1.0 - min(1.0, abs(float(y.mean()) - 0.5) * 2.0)
    return 0.5 * clip_score + 0.5 * balance
