"""Make the model files picx hosts in its own release (`models-v1`): published models that only take one picture size,
changed to take any size. Only the declared sizes change; the weights are untouched. Development only.

    uv run python scripts/convert_models.py --out /some/scratch/dir

Sources (all fully convolutional, so any size works):
- Painting styles, from the ONNX Model Zoo (fast neural style, PyTorch examples, BSD-3), fixed at 224×224:
  https://huggingface.co/onnxmodelzoo/<name>-9
- "Your own style", Magenta arbitrary image stylization (Apache-2.0) as ONNX, content fixed at 256×256:
  https://huggingface.co/nkyygitt/magenta-style-transfer-onnx
"""

import argparse
import hashlib
import urllib.request
from pathlib import Path

import onnx

ZOO = "https://huggingface.co/onnxmodelzoo/{name}-9/resolve/{rev}/{name}-9.onnx"
PAINTINGS = {
    "mosaic": "9a267ba8540fba8fb12bc78f3770e0fd9c923c56",
    "candy": "f24fcf558bd4564360f41cf3b5321975a33f962f",
    "udnie": "ab74109f694dc8117f5e39a8571ac53bf83618f6",
    "rain-princess": "205625e4c00565b6c0946814de6165116b271e58",
    "pointilism": "d9c3c80c36d238db4155f3029f996ce62b3c101f",
}
MAGENTA = "https://huggingface.co/nkyygitt/magenta-style-transfer-onnx/resolve/f47bce259076120cf397eada62e02d974e645f58/style_transfer.onnx"


def fetch(url: str, dest: Path) -> Path:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "picx-model-convert"})
        with urllib.request.urlopen(req, timeout=300) as r:
            dest.write_bytes(r.read())
    return dest


def any_size(src: Path, dest: Path, tensors: int | None, axes: tuple[int, int]) -> None:
    """Declare the height and width (`axes`) of the first `tensors` inputs and every output as free."""
    m = onnx.load(str(src))
    inputs = list(m.graph.input)[:tensors] if tensors else list(m.graph.input)
    for t in inputs + list(m.graph.output):
        d = t.type.tensor_type.shape.dim
        if len(d) == 4:
            d[axes[0]].dim_param, d[axes[1]].dim_param = "H", "W"
    del m.graph.value_info[:]
    onnx.checker.check_model(m)
    onnx.save(m, str(dest))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    out = Path(ap.parse_args().out)
    out.mkdir(parents=True, exist_ok=True)
    made = []
    for name, rev in PAINTINGS.items():
        src = fetch(ZOO.format(name=name, rev=rev), out / f"zoo-{name}.onnx")
        dest = out / f"paint-{name}.onnx"
        # only the photo input: initializers listed as inputs (old exports) keep their shapes
        any_size(src, dest, 1, (2, 3))
        made.append(dest)
    src = fetch(MAGENTA, out / "magenta.onnx")
    dest = out / "own-style.onnx"
    any_size(src, dest, 1, (1, 2))  # the content picture only; the style picture stays 256×256
    made.append(dest)
    for f in made:
        print(f"{f.name}\t{f.stat().st_size}\t{hashlib.sha256(f.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
