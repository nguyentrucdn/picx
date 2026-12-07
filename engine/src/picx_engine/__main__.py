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
    a = ap.parse_args()
    skip = [int(x) for x in a.skip.split(",") if x.strip()]
    return Server(a.db, a.cache_dir, a.models, a.idle_timeout, skip).serve()


if __name__ == "__main__":
    sys.exit(main())
