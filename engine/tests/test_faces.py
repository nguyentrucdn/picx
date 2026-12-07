from pathlib import Path

import cv2
import numpy as np
import pytest

from helpers import checker
from picx_engine.faces import FaceReader, FacesUnavailable, align
from picx_engine.imaging import load_preview
from picx_engine.models import Models

FACE = Path(__file__).parent / "fixtures" / "face.jpg"  # astronaut Eileen Collins; NASA, public domain


@pytest.fixture(scope="module")
def reader(models_dir):
    return FaceReader(models_dir)


@pytest.fixture(scope="module")
def photo():
    return load_preview(str(FACE))


def test_agrees_with_opencv(reader, photo, models_dir):
    det = Models(models_dir).detect(photo)[0]
    rec = cv2.FaceRecognizerSF_create(str(Path(models_dir) / "sface.onnx"), "")
    bgr = photo[..., ::-1].copy()
    theirs = rec.alignCrop(bgr, det.reshape(1, 15).astype(np.float32))
    ours = align(photo, det[4:14].reshape(5, 2))
    assert np.abs(ours.astype(int) - theirs[..., ::-1].astype(int)).mean() < 4
    feat = rec.feature(theirs).ravel()
    (found,) = reader.read(photo)
    assert found.vec.shape == (128,) and abs(np.linalg.norm(found.vec) - 1) < 1e-4
    assert found.vec @ (feat / np.linalg.norm(feat)) > 0.98


def test_the_same_face_stays_similar(reader, photo):
    (a,) = reader.read(photo)
    assert a.clear
    x, y, w, h = a.box
    assert 0.2 < x < 0.6 and 0 < y < 0.4 and 0.1 < w < 0.4 and 0.1 < h < 0.5
    h_px, w_px = photo.shape[:2]
    for other in (
        photo[:, ::-1].copy(),
        (photo * 0.5).astype(np.uint8),
        cv2.resize(photo, (w_px * 3, h_px * 3)),
        cv2.resize(photo, (w_px * 2 // 3, h_px * 2 // 3), interpolation=cv2.INTER_AREA),
    ):
        (b,) = reader.read(other)
        assert a.vec @ b.vec > 0.6


def test_small_or_blurred_faces_are_not_clear(reader, photo):
    small = np.zeros((1200, 1200, 3), np.uint8)
    small[:200, :200] = cv2.resize(photo, (200, 200), interpolation=cv2.INTER_AREA)
    for img in (small, cv2.GaussianBlur(photo, (0, 0), 7)):
        assert not any(f.clear for f in reader.read(img))


def test_no_face(reader):
    assert reader.read(checker()) == []


def test_a_missing_model_raises_faces_unavailable(tmp_path, photo):
    with pytest.raises(FacesUnavailable):
        FaceReader(str(tmp_path)).read(photo)
