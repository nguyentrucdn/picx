import cv2
import numpy as np


def gradient(w=400, h=300, seed=0):
    rng = np.random.default_rng(seed)
    x = np.linspace(0, 255, w, dtype=np.float32)
    y = np.linspace(0, 255, h, dtype=np.float32)[:, None]
    img = np.stack([np.broadcast_to(x, (h, w)), np.broadcast_to(y, (h, w)), np.full((h, w), 128, np.float32)], -1)
    img += rng.normal(0, 3, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def checker(w=400, h=300, cell=25):
    yy, xx = np.mgrid[0:h, 0:w]
    v = (((xx // cell) + (yy // cell)) % 2 * 255).astype(np.uint8)
    return cv2.merge([v, v, v])


def scene(w=480, h=360, seed=1):
    """Textured synthetic 'photo' with shapes, good for sharpness/blur tests."""
    rng = np.random.default_rng(seed)
    img = np.full((h, w, 3), 90, np.uint8)
    for _ in range(40):
        c = tuple(int(v) for v in rng.integers(0, 255, 3))
        p = tuple(int(v) for v in (rng.integers(0, w), rng.integers(0, h)))
        cv2.circle(img, p, int(rng.integers(5, 60)), c, -1)
        cv2.line(img, p, (int(rng.integers(0, w)), int(rng.integers(0, h))), c, 2)
    return img


def write_jpeg(path, img):
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(buf.tobytes())
    return path
