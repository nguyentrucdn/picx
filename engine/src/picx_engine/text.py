"""CLIP text encoder: turns search words into vectors comparable with the photos' embeddings."""

from pathlib import Path

import numpy as np

TEXT_FILES = {"model": "clip_text_q.onnx", "tokenizer": "clip_tokenizer.json"}
CONTEXT = 77
EOT = 49407


class TextUnavailable(Exception):
    """The text model is missing or unusable: content search is off, everything else works."""


class TextEncoder:
    """Loads on first use. Not thread-safe while loading: call from one thread."""

    def __init__(self, models_dir: str):
        self.dir = Path(models_dir)
        self._sess = self._tok = None

    def _load(self) -> None:
        if self._sess is not None:
            return
        try:
            from tokenizers import Tokenizer

            from .models import _session

            # read it ourselves: no path-encoding trouble on Windows
            self._tok = Tokenizer.from_str((self.dir / TEXT_FILES["tokenizer"]).read_text(encoding="utf-8"))
            self._sess = _session(self.dir / TEXT_FILES["model"])
        except Exception as e:  # noqa: BLE001
            self._tok = self._sess = None
            raise TextUnavailable(f"{type(e).__name__}: {e}") from e

    def token_ids(self, text: str) -> list[int]:
        """The model's 77 tokens: text longer than that is cut, keeping the end marker it reads the meaning from."""
        self._load()
        ids = self._tok.encode(text).ids
        if len(ids) > CONTEXT:
            ids = ids[: CONTEXT - 1]
        return ids + [EOT] * (CONTEXT - len(ids))

    def embed(self, texts: list[str]) -> np.ndarray:
        # One at a time: the quantized model's output depends slightly on what else is in the batch.
        ids = [np.array([self.token_ids(t)], dtype=np.int64) for t in texts]
        e = np.concatenate([self._sess.run(None, {"input_ids": i})[0] for i in ids]).astype(np.float32)
        return e / np.linalg.norm(e, axis=1, keepdims=True)
