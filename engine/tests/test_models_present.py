from importlib import resources
from pathlib import Path

import numpy as np
import onnxruntime as ort

from picx_engine import MODEL_FILES


def test_every_model_file_loads(models_dir):
    for name in MODEL_FILES.values():
        sess = ort.InferenceSession(str(Path(models_dir) / name), providers=["CPUExecutionProvider"])
        assert sess.get_inputs(), name


def test_prompt_embeddings_are_unit_norm():
    with resources.files("picx_engine").joinpath("data/prompts.npz").open("rb") as f:
        data = np.load(f)
        for key in ("aesthetic_pos", "aesthetic_neg"):
            assert data[key].shape == (3, 512)
            np.testing.assert_allclose(np.linalg.norm(data[key], axis=1), 1.0, atol=1e-4)
