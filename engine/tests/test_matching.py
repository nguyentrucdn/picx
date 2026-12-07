import numpy as np

from picx_engine import matching
from picx_engine.matching import match, query_vec, topics
from picx_engine.text import TextEncoder


def unit(v):
    return v / np.linalg.norm(v)


def rand(n, seed=0):
    v = np.random.default_rng(seed).normal(size=(n, 512)).astype(np.float32)
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def test_a_photo_can_match_several_topics():
    t = {x.key: x for x in topics()}
    photo = unit(matching.bank().mean(0) + t["birthdays"].vec + t["desserts"].vec)[None]
    assert match(photo, t["birthdays"].vec)[0] >= t["birthdays"].min
    assert match(photo, t["desserts"].vec)[0] >= t["desserts"].min
    assert match(photo, t["airplanes"].vec)[0] < t["airplanes"].min


def test_score_ignores_a_querys_overall_level():
    imgs, bank, q = rand(5, 1), rand(100, 2), rand(1, 3)[0]
    shift = 0.3 * q  # a word that scores high for every photo
    np.testing.assert_allclose(match(imgs + shift, q, bank + shift), match(imgs, q, bank), atol=1e-3)


def test_no_images_gives_no_scores():
    assert match(np.zeros((0, 512), np.float32), rand(1)[0]).shape == (0,)


def test_topics_are_few_unit_length_and_unique():
    ts = topics()
    assert 20 <= len(ts) <= 40
    assert len({t.key for t in ts}) == len({t.name for t in ts}) == len(ts)
    for t in ts:
        assert t.vec.shape == (512,) and abs(np.linalg.norm(t.vec) - 1) < 1e-3


def test_typed_words_find_the_same_topic(models_dir):
    q = query_vec("flower", TextEncoder(models_dir))
    assert max(topics(), key=lambda t: float(t.vec @ q)).key == "flowers"
