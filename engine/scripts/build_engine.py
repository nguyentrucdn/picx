"""Build the standalone engine (PyInstaller onedir) into engine/dist/picx-engine.

    uv run python scripts/build_engine.py
"""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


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
        str(entry),
    ]
    try:
        return subprocess.call(cmd)
    finally:
        entry.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
