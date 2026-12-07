import numpy as np
import pytest

from picx_engine.text import TextEncoder, TextUnavailable


@pytest.fixture(scope="module")
def enc(models_dir):
    return TextEncoder(models_dir)


def test_words_match_their_kin(enc):
    e = enc.embed(["a photo of a dog", "a photo of a puppy", "a photo of a bridge"])
    assert e.shape == (3, 512) and e.dtype == np.float32
    np.testing.assert_allclose(np.linalg.norm(e, axis=1), 1.0, atol=1e-4)
    assert e[0] @ e[1] > e[0] @ e[2]


def test_odd_text_embeds(enc):
    e = enc.embed(["🎂", "bãi biển", "%", "", "word " * 500])
    assert e.shape == (5, 512) and np.isfinite(e).all()


def test_long_text_keeps_its_end_marker(enc):
    ids = enc.token_ids("word " * 500)
    assert len(ids) == 77 and ids[-1] == 49407 and ids[-2] != 49407


def test_missing_files_raise_text_unavailable(tmp_path):
    with pytest.raises(TextUnavailable):
        TextEncoder(str(tmp_path)).embed(["dog"])


def test_a_text_embeds_the_same_alone_or_among_others(enc):
    np.testing.assert_array_equal(enc.embed(["a beach"])[0], enc.embed(["a dog", "a beach"])[1])


def test_the_shipped_prompts_still_come_out_of_the_encoder(enc):
    from importlib import resources

    with resources.files("picx_engine").joinpath("data/prompts.npz").open("rb") as f:
        assert enc.embed(["a sharp, high quality photo"])[0] @ np.load(f)["aesthetic_pos"][1] > 0.99
