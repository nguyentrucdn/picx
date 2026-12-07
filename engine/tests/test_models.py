import cv2
import numpy as np
import pytest

from picx_engine.models import Models, eyes_from_blendshapes
from helpers import checker, gradient, scene


@pytest.fixture(scope="module")
def models(models_dir):
    return Models(models_dir)


def cos(a, b):
    return float(a @ b)


def test_embedding_is_unit_norm_and_stable_under_small_crop(models):
    a = scene()
    e = models.embed(a)
    assert e.shape == (512,)
    assert abs(np.linalg.norm(e) - 1) < 1e-4
    h, w = a.shape[:2]
    crop = cv2.resize(a[int(h * 0.05): int(h * 0.95), int(w * 0.05): int(w * 0.95)], (w, h))
    assert cos(e, models.embed(crop)) >= 0.9


def test_unrelated_images_are_less_similar(models):
    a = models.embed(scene(seed=1))
    b = models.embed(scene(seed=1)[:, ::-1].copy())
    c = models.embed(checker())
    assert cos(a, c) < cos(a, b)


def test_aesthetic_is_a_probability(models):
    v = models.aesthetic(models.embed(scene()))
    assert 0.0 <= v <= 1.0


def test_no_faces_in_synthetic_images(models):
    assert models.faces(gradient()) == []
    assert models.faces(checker()) == []


def test_eyes_from_blendshapes():
    b = np.zeros(52, np.float32)
    b[9] = b[10] = 0.8
    assert eyes_from_blendshapes(b) == pytest.approx(0.2)
