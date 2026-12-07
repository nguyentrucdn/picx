"""Which photos look like some words, or one of the ready-made topics."""

import json
from functools import lru_cache
from importlib import resources
from typing import NamedTuple

import numpy as np

from .text import TextEncoder

# Score limit for typed words; ready-made topics have their own ("min" in topics.json). See docs/topic-quality.md.
MATCH_MIN = 0.025
# A photo fits a subject when at most this many rival subjects fit it better: one photo can fit several.
RIVAL_RANK = 5
# Rivals this close in meaning to the query are not rivals ("puppy" and "dogs").
SAME_MEANING = 0.93

_DATA = resources.files("picx_engine").joinpath("data")


class Topic(NamedTuple):
    key: str
    name: str
    vec: np.ndarray
    min: float


@lru_cache(maxsize=1)
def bank() -> np.ndarray:
    """Embeddings of ordinary photos, to tell a word that fits this photo from one that fits any photo."""
    with _DATA.joinpath("bank.npz").open("rb") as f:
        return np.load(f)["bank"].astype(np.float32)


def topic_list() -> list[dict]:
    return json.loads(_DATA.joinpath("topics.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _vectors() -> dict[str, np.ndarray]:
    with _DATA.joinpath("topics.npz").open("rb") as f:
        return dict(np.load(f))


@lru_cache(maxsize=1)
def topics() -> list[Topic]:
    return [Topic(t["key"], t["name"], _vectors()[t["key"]], t.get("min", MATCH_MIN)) for t in topic_list()]


@lru_cache(maxsize=1)
def rivals() -> np.ndarray:
    """Everything else a photo might show: the topics and other everyday subjects."""
    return np.stack([*(t.vec for t in topics()), *_vectors()["_rivals"]])


def query_vec(text: str, enc: TextEncoder) -> np.ndarray:
    return enc.embed([f"a photo of {text.strip()}"])[0]


def _fit(images: np.ndarray, q: np.ndarray, reference: np.ndarray) -> np.ndarray:
    """Similarity above what an ordinary photo has: some words score high, or low, for every photo."""
    return images @ q - np.median(reference @ q, axis=0)


def rival_fits(images: np.ndarray, reference: np.ndarray | None = None) -> np.ndarray:
    """Each image's fit to every rival subject; pass it to match() to score many queries on the same images."""
    return _fit(images, rivals().T, bank() if reference is None else reference)


def match(
    images: np.ndarray, q: np.ndarray, reference: np.ndarray | None = None, fits: np.ndarray | None = None
) -> np.ndarray:
    """Score of each image for a query, judged on its own (a photo can fit many)."""
    ref = bank() if reference is None else reference
    if not len(images):
        return np.zeros(0, np.float32)
    fits = rival_fits(images, ref) if fits is None else fits
    others = fits[:, rivals() @ q < SAME_MEANING]
    return _fit(images, q, ref) - np.partition(others, -RIVAL_RANK, axis=1)[:, -RIVAL_RANK]
