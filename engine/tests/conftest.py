from pathlib import Path

import pytest

ENGINE = Path(__file__).resolve().parent.parent
MODELS = ENGINE / "models"


@pytest.fixture(scope="session")
def models_dir() -> str:
    return str(MODELS)
