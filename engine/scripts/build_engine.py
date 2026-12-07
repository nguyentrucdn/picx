"""Build the standalone engine (PyInstaller onedir) into engine/dist/picx-engine.

    uv run python scripts/build_engine.py
"""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def drop_unused_runtime(root: Path) -> None:
    """onnxruntime's wheel may hold its library twice: built into the Python module, and on its own for C programs."""
    capi = next(root.rglob("onnxruntime/capi"))
    module = b"".join(f.read_bytes() for f in capi.glob("onnxruntime_pybind11_state*"))
    for pattern in ("libonnxruntime.*", "onnxruntime.dll"):
        for lib in capi.glob(pattern):
            if lib.name.encode() not in module:
                print(f"dropping {lib.name} ({lib.stat().st_size >> 20} MB)")
                lib.unlink()


def strip_symbols(root: Path) -> None:
    """macOS: local symbols are only for debugging. Stripping breaks the signature Apple Silicon needs, so sign again."""
    for f in [*root.rglob("onnxruntime_pybind11_state*.so"), *root.rglob("tokenizers*.so"), *root.rglob("libpython*.dylib")]:
        if f.is_symlink():
            continue
        subprocess.run(["strip", "-x", str(f)], check=True, stderr=subprocess.DEVNULL)
        subprocess.run(["codesign", "--force", "--sign", "-", str(f)], check=True, stderr=subprocess.DEVNULL)


def main() -> int:
    entry = ROOT / "scripts" / "engine_entry.py"
    entry.write_text("from picx_engine.__main__ import main\nimport sys\nsys.exit(main())\n")
    for d in (ROOT / "build", ROOT / "dist" / "picx-engine"):
        shutil.rmtree(d, ignore_errors=True)
    cmd = [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir", "--name", "picx-engine",
        "--distpath", str(ROOT / "dist"), "--workpath", str(ROOT / "build"), "--specpath", str(ROOT / "build"),
        "--collect-data", "picx_engine",
        "--exclude-module", "tkinter", "--exclude-module", "matplotlib",
        # tokenizers depends on it for downloads picx never makes; keep network code out of the engine
        "--exclude-module", "huggingface_hub",
        # build-time only, but onnxruntime's unused tools import it
        "--exclude-module", "onnx", "--exclude-module", "ml_dtypes",
        # the engine only reads picx's own JPEG previews
        "--exclude-module", "PIL._avif",
        str(entry),
    ]
    try:
        if code := subprocess.call(cmd):
            return code
        out = ROOT / "dist" / "picx-engine"
        drop_unused_runtime(out)
        if sys.platform == "darwin":
            strip_symbols(out)
        return 0
    finally:
        entry.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
