"""Newline-delimited JSON-RPC over stdio."""

import json
import queue
import sys
import threading
import time

from .runner import CRASH_ERROR, Job, ModelsUnavailable, Runner

EXIT_MODELS_BROKEN = 3
from .store import Store
from .aitools import colorize, deblur, depth, erase, face_parts_mask, make_mask, read_text, restore_faces, select, upscale
from .faces import face_spots
from .models import Models
from .stylize import stylize


# Requests that take seconds (a model run on a whole photo): one at a time, on their own thread.
STYLING_THREAD = ("stylize", "faces", "mask", "colorize", "erase", "upscale", "select", "depth", "deblur", "read_text", "restore")


class Server:
    def __init__(self, db: str, cache_dir: str, models_dir: str, idle_timeout: float, skip: list[int], skip_faces: list[int] = [], no_people: bool = False):  # noqa: B006
        self.out_lock = threading.Lock()
        self.handling = threading.Lock()  # held while a request is carried out and answered
        self.store = Store(db, cache_dir)
        self.runner = Runner(self.store, Store(db, cache_dir), models_dir, self.emit)
        self.idle_timeout = idle_timeout
        self.active_at = time.monotonic()  # last request answered or job finished
        self.stop = threading.Event()
        # Restyling a photo takes seconds: it runs on its own thread, so analysis and other requests carry on. Finding
        # faces for accessories runs there too.
        self.models_dir = models_dir
        self.face_models = None
        self.styling = 0  # requests not yet answered; the engine does not idle out while any are
        self.style_jobs: queue.Queue = queue.Queue()
        threading.Thread(target=self.style_loop, daemon=True).start()
        self.runner.skip = set(skip)
        self.runner.skip_faces = set(skip_faces)
        self.runner.no_people = no_people
        for mid in skip:
            row = self.store.con.execute("SELECT content_hash FROM media WHERE id = ?", (mid,)).fetchone()
            if row:
                self.store.save_failed(mid, row[0], CRASH_ERROR)

    def emit(self, msg: dict) -> None:
        with self.out_lock:
            sys.stdout.write(json.dumps(msg) + "\n")
            sys.stdout.flush()

    def handle(self, line: str) -> None:
        try:
            req = json.loads(line)
            rid, method, params = req.get("id"), req.get("method"), req.get("params") or {}
        except (json.JSONDecodeError, AttributeError) as e:
            self.emit({"event": "error", "message": f"bad request: {e}"})
            return
        if method in STYLING_THREAD:
            with self.out_lock:
                self.styling += 1
            self.style_jobs.put((rid, method, params))
            return
        try:
            result = self.dispatch(method, params)
            self.emit({"id": rid, "result": result})
        except Exception as e:  # noqa: BLE001
            self.emit({"id": rid, "error": f"{type(e).__name__}: {e}"})

    def dispatch(self, method: str, p: dict):
        r = self.runner
        if method == "analyze":
            ids = p.get("ids")
            mode = p.get("mode", "auto")
            if mode not in ("auto", "regroup", "full"):
                raise ValueError(f"unknown mode {mode}")
            since = p.get("since")
            job = Job(
                tuple(sorted(int(i) for i in ids)) if ids is not None else None,
                mode,
                bool(p.get("foreground", False)),
                int(since) if since is not None else None,
            )
            return {"queued": r.submit(job)}
        if method == "search":
            return r.search(str(p["text"]))
        if method == "embed":
            return {"embedding": r.embed(str(p["text"]))}
        if method == "check_faces":  # scripts/check-packaged-app.mjs only: the face models are bundled and work
            return {"faces": r.check_faces(str(p["photo"]))}
        if method == "refresh_collections":
            r.refresh_collections()
            return {}
        if method == "pause":
            r.pause()
            return {}
        if method == "resume":
            r.resume()
            return {}
        if method == "cancel":
            r.cancel()
            return {}
        if method == "status":
            return r.status()
        if method == "shutdown":
            self.stop.set()
            r.cancel()
            return {}
        raise ValueError(f"unknown method {method}")

    def detect(self, img):
        """Faces in a picture (YuNet, bundled): rows of x, y, w, h, five points, score, in its pixels."""
        if self.face_models is None:
            self.face_models = Models(self.models_dir)
        return self.face_models.detect(img)

    def style_loop(self) -> None:
        while True:
            rid, method, p = self.style_jobs.get()
            try:
                if method == "faces":
                    if self.face_models is None:
                        self.face_models = Models(self.models_dir)
                    result = {"faces": face_spots(str(p["photo"]), self.face_models)}
                elif method == "mask":
                    parts = [[int(c) for c in part] for part in p["parts"]]
                    if p["recipe"].get("faces"):  # a model of aligned faces: each face found, then its parts
                        result = face_parts_mask(str(p["photo"]), str(p["model"]), dict(p["recipe"]), parts, str(p["out"]), self.detect)
                    else:
                        result = make_mask(str(p["photo"]), str(p["model"]), dict(p["recipe"]), parts, str(p["out"]))
                elif method == "colorize":
                    result = colorize(str(p["photo"]), str(p["model"]), dict(p["recipe"]), str(p["out"]))
                elif method == "erase":
                    result = erase(str(p["photo"]), str(p["model"]), dict(p["recipe"]), list(p["strokes"]), str(p["out"]))
                elif method == "select":
                    result = select(str(p["photo"]), str(p["model"]), dict(p["recipe"]), list(p["points"]), str(p["out"]))
                elif method == "depth":
                    result = depth(str(p["photo"]), str(p["model"]), dict(p["recipe"]), str(p["out"]))
                elif method == "deblur":
                    result = deblur(str(p["photo"]), str(p["model"]), dict(p["recipe"]), str(p["out"]))
                elif method == "restore":
                    result = restore_faces(str(p["photo"]), str(p["model"]), dict(p["recipe"]), str(p["out"]), self.detect)
                elif method == "read_text":
                    result = read_text(str(p["photo"]), str(p["model"]), str(p["reader"]), dict(p["recipe"]))
                elif method == "upscale":
                    scale = int(p["scale"])
                    if scale not in (2, 4):
                        raise ValueError("scale must be 2 or 4")
                    result = upscale(str(p["png"]), str(p["model"]), dict(p["recipe"]), scale, str(p["out"]))
                else:
                    result = stylize(
                        str(p["photo"]), str(p["model"]), dict(p["recipe"]), str(p["out"]),
                        str(p["style_image"]) if p.get("style_image") else None,
                    )
                self.emit({"id": rid, "result": result})
            except Exception as e:  # noqa: BLE001
                self.emit({"id": rid, "error": f"{type(e).__name__}: {e}"})
            finally:
                with self.out_lock:
                    self.styling -= 1
                self.active_at = time.monotonic()

    def read_loop(self) -> None:
        for line in sys.stdin:
            if line.strip():
                with self.handling:
                    self.handle(line)
                    self.active_at = time.monotonic()
            if self.stop.is_set():
                break
        self.stop.set()
        self.runner.cancel()

    def serve(self) -> int:
        threading.Thread(target=self.read_loop, daemon=True).start()
        self.active_at = time.monotonic()
        while not self.stop.is_set():
            job = self.runner.next_job(timeout=0.5)
            if job is None:
                with self.handling:  # never exit in the middle of answering a request
                    if self.runner.status()["state"] == "idle" and not self.styling and time.monotonic() - self.active_at > self.idle_timeout:
                        self.emit({"event": "idle"})
                        return 0
                continue
            try:
                self.runner.run(job)
            except ModelsUnavailable as e:
                with self.handling:  # answer the request that started this job before exiting
                    self.emit({"event": "error", "fatal": True, "message": f"models unavailable: {e}"})
                return EXIT_MODELS_BROKEN
            except Exception as e:  # noqa: BLE001
                self.emit({"event": "error", "message": f"{type(e).__name__}: {e}"})
            finally:
                self.runner.finish()
                self.active_at = time.monotonic()
        return 0
