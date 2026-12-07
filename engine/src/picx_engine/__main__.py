import argparse
import os
import sys

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")


def main() -> int:
    from .server import Server

    ap = argparse.ArgumentParser(prog="picx-engine")
    ap.add_argument("--db", required=True)
    ap.add_argument("--cache-dir", required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--idle-timeout", type=float, default=60.0)
    ap.add_argument("--skip", default="")
    ap.add_argument("--skip-faces", default="")
    ap.add_argument("--no-people", action="store_true")
    a = ap.parse_args()
    skip, skip_faces = ([int(x) for x in s.split(",") if x.strip()] for s in (a.skip, a.skip_faces))
    # picx sends UTF-8; Windows would have Python read it as the system's one-byte encoding.
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    return Server(a.db, a.cache_dir, a.models, a.idle_timeout, skip, skip_faces, a.no_people).serve()


if __name__ == "__main__":
    sys.exit(main())
