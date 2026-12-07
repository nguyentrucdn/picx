import cv2
import numpy as np

from picx_engine.imaging import exposure, hamming, load_preview, phash, sharpness
from helpers import checker, gradient, scene, write_jpeg


def test_phash_survives_resize_and_separates_different_images():
    a = scene()
    small = cv2.resize(a, (240, 180), interpolation=cv2.INTER_AREA)
    assert hamming(phash(a), phash(small)) <= 4
    assert hamming(phash(gradient()), phash(checker())) >= 20


def test_phash_fits_signed_int64():
    for img in (scene(), gradient(), checker()):
        h = phash(img)
        assert -(2**63) <= h < 2**63


def test_blur_lowers_sharpness():
    a = scene()
    g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
    assert sharpness(cv2.GaussianBlur(g, (0, 0), 3)) < sharpness(g)


def test_exposure_penalises_black_and_white_frames():
    black = np.zeros((200, 200, 3), np.uint8)
    white = np.full((200, 200, 3), 255, np.uint8)
    mid = np.clip(np.random.default_rng(0).normal(128, 30, (200, 200, 3)), 0, 255).astype(np.uint8)
    assert exposure(black) < 0.3
    assert exposure(white) < 0.3
    assert exposure(mid) > 0.7


def test_load_preview_handles_unicode_paths_and_garbage(tmp_path):
    p = write_jpeg(tmp_path / "ảnh 📷" / "IMG 1.jpg", scene())
    img = load_preview(str(p))
    assert img is not None and img.shape[2] == 3
    bad = tmp_path / "bad.jpg"
    bad.write_bytes(b"not a jpeg")
    assert load_preview(str(bad)) is None
    assert load_preview(str(tmp_path / "missing.jpg")) is None
