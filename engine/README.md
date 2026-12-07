# picx engine

Local photo analysis for picx: CLIP embeddings, perceptual hashes, sharpness/exposure, faces and
eye openness, similarity grouping and best-pick scoring. Spoken to by the Electron app over
newline-delimited JSON on stdio. Runs fully offline.

```bash
uv sync                                  # create the venv
uv run python scripts/fetch_models.py    # download CLIP + YuNet (verified by sha256)
uv run pytest -q
```
