"""Make the AI tool models picx hosts in its own release (`models-v1`), from their authors' official weights. Development
only; needs PyTorch, which picx itself never uses:

    uv run --no-project --with torch --with torchvision --with opencv-python-headless --with onnx --with onnxscript \
        --with onnxruntime --with numpy python scripts/convert_ai_tools.py --out DIR

- Enlarge: Real-ESRGAN "general x4v3" (BSD-3), https://github.com/xinntao/Real-ESRGAN, release v0.2.5.0. Its small
  network (SRVGGNetCompact) is written out below; any picture size.
- Colourise: DDColor tiny (Apache-2.0), https://github.com/piddnad/DDColor, weights piddnad/ddcolor_paper_tiny. Built with
  the repository's own model code (cloned at a fixed commit into DIR), exported at 512 × 512 as its export script does.
  In: the photo's lightness as a grey RGB picture, 0–1; out: Lab a and b at 512 × 512.
"""

import argparse
import hashlib
import subprocess
import sys
import urllib.request
from pathlib import Path

import torch
from torch import nn

ESRGAN = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth"
ESRGAN_SHA = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
DDCOLOR_REPO = "https://github.com/piddnad/DDColor.git"
DDCOLOR_COMMIT = "2adb63f2656ac41cbdf7b894cddd94121a3faf13"
DDCOLOR_WEIGHTS = "https://huggingface.co/piddnad/ddcolor_paper_tiny/resolve/cf9fd99c1d7472689ec7413441c1b799a51866a3/pytorch_model.bin"


def fetch(url: str, dest: Path) -> Path:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "picx-model-convert"})
        with urllib.request.urlopen(req, timeout=600) as r:
            dest.write_bytes(r.read())
    return dest


class SRVGGNetCompact(nn.Module):
    """Real-ESRGAN's compact network: convolutions with PReLU at the input size, then a pixel shuffle, plus the input
    enlarged by nearest neighbour."""

    def __init__(self, feat: int = 64, convs: int = 32, scale: int = 4):
        super().__init__()
        self.scale = scale
        body: list[nn.Module] = [nn.Conv2d(3, feat, 3, 1, 1), nn.PReLU(num_parameters=feat)]
        for _ in range(convs):
            body += [nn.Conv2d(feat, feat, 3, 1, 1), nn.PReLU(num_parameters=feat)]
        body.append(nn.Conv2d(feat, 3 * scale * scale, 3, 1, 1))
        self.body = nn.ModuleList(body)
        self.upsampler = nn.PixelShuffle(scale)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = x
        for layer in self.body:
            out = layer(out)
        return self.upsampler(out) + nn.functional.interpolate(x, scale_factor=self.scale, mode="nearest")


def esrgan(out: Path, work: Path) -> Path:
    pth = fetch(ESRGAN, work / "realesr-general-x4v3.pth")
    if hashlib.sha256(pth.read_bytes()).hexdigest() != ESRGAN_SHA:
        raise SystemExit("realesr-general-x4v3.pth is not the published file")
    net = SRVGGNetCompact()
    net.load_state_dict(torch.load(pth, map_location="cpu", weights_only=True)["params"], strict=True)
    net.eval()
    dest = out / "enlarge-realesr-general-x4v3.onnx"
    torch.onnx.export(
        net, torch.rand(1, 3, 64, 64), str(dest), opset_version=17, input_names=["x"], output_names=["y"],
        dynamic_axes={"x": {2: "h", 3: "w"}, "y": {2: "h4", 3: "w4"}}, dynamo=False,
    )
    return dest


def ddcolor(out: Path, work: Path) -> Path:
    repo = work / "DDColor"
    if not (repo / ".git").exists():
        subprocess.run(["git", "clone", "-q", DDCOLOR_REPO, str(repo)], check=True)
    subprocess.run(["git", "-C", str(repo), "checkout", "-q", DDCOLOR_COMMIT], check=True)
    sys.path.insert(0, str(repo))
    from basicsr.archs.ddcolor_arch import DDColor  # the authors' model code

    weights = fetch(DDCOLOR_WEIGHTS, work / "ddcolor_paper_tiny.bin")
    net = DDColor(
        encoder_name="convnext-t", decoder_name="MultiScaleColorDecoder", input_size=[512, 512], num_output_channels=2,
        last_norm="Spectral", do_normalize=False, num_queries=100, num_scales=3, dec_layers=9,
    )
    state = torch.load(weights, map_location="cpu", weights_only=True)
    state = state.get("params", state)
    missing, unexpected = net.load_state_dict(state, strict=False)
    if [k for k in missing if "num_batches_tracked" not in k] or unexpected:
        raise SystemExit(f"DDColor weights don't fit: missing {missing[:5]}, unexpected {unexpected[:5]}")
    net.eval()
    dest = out / "colorize-ddcolor-tiny.onnx"
    torch.onnx.export(net, torch.rand(1, 3, 512, 512), str(dest), opset_version=17, input_names=["x"], output_names=["y"], dynamo=False)
    return dest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    work = a.out / "work"
    work.mkdir(exist_ok=True)
    for f in (esrgan(a.out, work), ddcolor(a.out, work)):
        body = f.read_bytes()
        print(f"{f.name}: {len(body)} bytes, sha256 {hashlib.sha256(body).hexdigest()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
