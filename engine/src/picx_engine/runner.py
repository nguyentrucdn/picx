"""Analysis jobs: per-photo signals, then regrouping. Runs on a worker thread."""

import base64
import gc
import os
import sys
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Callable

import numpy as np

from . import collections, people
from .faces import FaceReader, FacesUnavailable
from .grouping import PRESETS, build_groups
from .imaging import exposure, load_preview, phash, sharpness
from .matching import MATCH_MIN, match, query_vec
from .models import Models
from .scoring import Signals, rank_group
from .store import Store
from .text import TextEncoder

CRASH_ERROR = "engine crashed on this file"
REGROUP_EVERY_ITEMS = 200
REGROUP_EVERY_S = 300


class ModelsUnavailable(Exception):
    """Model files are missing or unusable: the job cannot run and no photo should be marked failed."""


@dataclass(frozen=True)
class Job:
    ids: tuple[int, ...] | None
    mode: str  # auto | regroup | full
    foreground: bool
    since: int | None = None  # full mode: skip items already re-analysed at/after this time (ms)


def lower_priority() -> None:
    try:
        if sys.platform == "win32":
            import ctypes

            BELOW_NORMAL = 0x00004000
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), BELOW_NORMAL)
        else:
            os.nice(10)
    except Exception:
        pass


class Runner:
    def __init__(self, store: Store, count_store: Store, models_dir: str, emit: Callable[[dict], None]):
        self.store = store
        self.count_store = count_store  # separate connection: used from the reader thread
        self._count_lock = threading.Lock()
        self.models_dir = models_dir
        self.emit = emit
        self.jobs: deque[Job] = deque()
        self.cond = threading.Condition()
        self.paused = False
        self.cancelled = False
        self.state = "idle"
        self.done = 0
        self.total = 0
        self._models: Models | None = None
        self._faces: FaceReader | None = None
        self._lowered = False
        self.skip: set[int] = set()
        self.skip_faces: set[int] = set()  # photos that crashed the engine while finding people
        self.no_people = False  # finding people keeps crashing: leave it out
        self._text = TextEncoder(models_dir)
        self._images: tuple | None = None  # (stamp, ids, embeddings) of the last search

    # --- control (called from the reader thread) ---------------------------
    def submit(self, job: Job) -> int:
        with self.cond:
            if job not in self.jobs:
                self.jobs.append(job)
            self.cond.notify_all()
        if job.mode == "regroup":
            return 0
        with self._count_lock:
            return len(self._pending(self.count_store, job))

    def _pending(self, store: Store, job: Job):
        ids = list(job.ids) if job.ids is not None else None
        return store.pending(ids, job.mode == "full", skip=self.skip, since=job.since)

    def pause(self) -> None:
        with self.cond:
            self.paused = True
            self.cond.notify_all()

    def resume(self) -> None:
        with self.cond:
            self.paused = False
            self.cond.notify_all()

    def cancel(self) -> None:
        with self.cond:
            self.jobs.clear()
            self.cancelled = True
            self.cond.notify_all()

    def status(self) -> dict:
        with self.cond:
            state = "paused" if self.paused and (self.state == "running" or self.jobs) else self.state
            if state == "idle" and self.jobs:
                state = "running"
            return {"state": state, "done": self.done, "total": self.total}

    # --- search and collections (reader thread; independent of any job) -------
    def embed(self, text: str) -> str:
        return base64.b64encode(np.asarray(query_vec(text, self._text), "<f4").tobytes()).decode()

    def search(self, text: str) -> dict:
        q = query_vec(text, self._text)
        with self._count_lock:
            stamp = self.count_store.embeddings_stamp()
            if self._images is None or self._images[0] != stamp:
                self._images = (stamp, *self.count_store.embeddings())
            unanalyzed = self.count_store.unanalyzed()
        _, ids, images = self._images
        s = match(images, q)
        order = [j for j in np.argsort(-s, kind="stable") if s[j] >= MATCH_MIN]
        return {"hits": [[int(ids[j]), float(s[j])] for j in order], "unanalyzed": unanalyzed}

    def check_faces(self, photo: str) -> int:
        return len(FaceReader(self.models_dir).read(load_preview(photo)))

    def refresh_collections(self) -> None:
        with self._count_lock:
            collections.refresh(self.count_store)

    # --- worker --------------------------------------------------------------
    def next_job(self, timeout: float) -> Job | None:
        with self.cond:
            if not self.jobs:
                self.cond.wait(timeout)
            if not self.jobs:
                return None
            self.cancelled = False
            self.state = "running"
            return self.jobs.popleft()

    def finish(self) -> None:
        with self.cond:
            self.state = "idle" if not self.jobs else "running"
            if not self.jobs:
                self._models = self._faces = None
                gc.collect()

    def _wait_if_paused(self) -> bool:
        """Block while paused. Returns False if the job was cancelled."""
        with self.cond:
            while self.paused and not self.cancelled:
                self.cond.wait(0.5)
            return not self.cancelled

    def run(self, job: Job) -> None:
        if not job.foreground and not self._lowered:
            lower_priority()
            self._lowered = True
        if job.mode != "regroup":
            if not self._analyze(job) or not self._find_faces():
                return
        if not self._wait_if_paused():
            return
        self._regroup()

    def _analyze(self, job: Job) -> bool:
        pending = self._pending(self.store, job)
        if pending and self._models is None:
            m = Models(self.models_dir)
            try:
                m.preload()
            except Exception as e:  # noqa: BLE001
                raise ModelsUnavailable(f"{type(e).__name__}: {e}") from e
            self._models = m
        self.done, self.total = 0, len(pending)
        last_regroup, since_regroup = time.monotonic(), 0
        for p in pending:
            if not self._wait_if_paused():
                return False
            # Group edits and strictness changes should not wait for a long analysis to finish, and
            # groups should appear as they are found.
            if self._take_regroup_jobs() or since_regroup >= REGROUP_EVERY_ITEMS or (
                since_regroup and time.monotonic() - last_regroup >= REGROUP_EVERY_S
            ):
                self._regroup()
                last_regroup, since_regroup = time.monotonic(), 0
            self.emit({"event": "progress", "phase": "analyzing", "done": self.done, "total": self.total, "current": p.id})
            try:
                self._analyze_one(p)
            except Exception as e:  # noqa: BLE001 — one bad file must not stop the run
                self.store.save_failed(p.id, p.content_hash, f"{type(e).__name__}: {e}")
            self.done += 1
            since_regroup += 1
        self.emit({"event": "progress", "phase": "analyzing", "done": self.done, "total": self.total, "current": None})
        return True

    def _find_faces(self) -> bool:
        """Scan photos for who is in them, if the user turned People on. Returns False if the job was cancelled."""
        if self.no_people:
            return True
        pending = [p for p in self.store.pending_faces() if p.id not in self.skip and p.id not in self.skip_faces]
        if not pending:
            return True
        if self._faces is None:
            self._faces = FaceReader(self.models_dir)
        self.done, self.total = 0, len(pending)
        for p in pending:
            if not self._wait_if_paused():
                return False
            if self._take_regroup_jobs() or (self.done and self.done % REGROUP_EVERY_ITEMS == 0):
                self._regroup()  # people appear as they are found
            self.emit({"event": "progress", "phase": "people", "done": self.done, "total": self.total, "current": p.id})
            try:
                img = load_preview(p.preview_path)
                if img is None:  # nothing to look at yet: next time
                    self.done += 1
                    continue
                faces = self._faces.read(img)
            except FacesUnavailable as e:
                print(f"people not available: {e}", file=sys.stderr, flush=True)
                return True
            except Exception as e:  # noqa: BLE001 — one bad photo must not stop the run
                print(f"faces of {p.id} not read: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
                faces = []
            if not self.store.save_faces(p.id, p.content_hash, faces) and not self.store.find_people():
                return True  # turned off meanwhile
            self.done += 1
        self.emit({"event": "progress", "phase": "people", "done": self.done, "total": self.total, "current": None})
        return True

    def _take_regroup_jobs(self) -> bool:
        with self.cond:
            regroups = [j for j in self.jobs if j.mode == "regroup"]
            for j in regroups:
                self.jobs.remove(j)
            return bool(regroups)

    def _analyze_one(self, p) -> None:
        img = load_preview(p.preview_path)
        if img is None:
            self.store.save_failed(p.id, p.content_hash, "preview not readable")
            return
        if self._models is None:
            self._models = Models(self.models_dir)
        m = self._models
        emb = m.embed(img)
        faces = m.faces(img)
        eyes = [f.eyes_open for f in faces if f.eyes_open is not None]
        sig = Signals(
            p.id,
            sharpness(img),
            exposure(img),
            m.aesthetic(emb),
            len(faces),
            min(eyes) if eyes else None,
            faces[0].sharpness if faces else None,
        )
        self.store.save_ok(p.id, p.content_hash, sig, emb, phash(img))

    def _regroup(self) -> None:
        self.emit({"event": "progress", "phase": "grouping", "done": 0, "total": 0, "current": None})
        items, signals, must, cannot, preset = self.store.grouping_inputs()
        groups = build_groups(items, must, cannot, PRESETS[preset])
        ranked = [rank_group([signals[i] for i in g]) for g in groups]
        self.store.replace_groups(ranked)
        for what, update in (("collections", collections.refresh), ("people", people.assign)):
            try:
                update(self.store)
            except Exception as e:  # noqa: BLE001 — grouping must not fail because these did
                print(f"{what} not updated: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
        self.emit({"event": "groups", "count": len(ranked)})
