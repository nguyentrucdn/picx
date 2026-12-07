import json
import queue
import sqlite3
import subprocess
import sys
import threading
import time
from pathlib import Path

import cv2
import numpy as np
import pytest

from helpers import checker, scene, write_jpeg
from test_store import make_db


class Engine:
    def __init__(self, db, cache, models_dir, *extra):
        self.p = subprocess.Popen(
            [sys.executable, "-m", "picx_engine", "--db", db, "--cache-dir", cache, "--models", models_dir, *extra],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1,
        )
        self.q: queue.Queue = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        self.next_id = 1

    def _read(self):
        for line in self.p.stdout:
            self.q.put(json.loads(line))

    def send_raw(self, text):
        self.p.stdin.write(text + "\n")
        self.p.stdin.flush()

    def call(self, method, **params):
        rid = self.next_id
        self.next_id += 1
        self.send_raw(json.dumps({"id": rid, "method": method, "params": params}))
        return self.wait(lambda m: m.get("id") == rid)

    def wait(self, pred, timeout=60):
        end = time.time() + timeout
        seen = []
        while time.time() < end:
            try:
                m = self.q.get(timeout=0.2)
            except queue.Empty:
                continue
            seen.append(m)
            if pred(m):
                return m
        raise AssertionError(f"timeout; saw {seen[-5:]}")

    def close(self):
        if self.p.poll() is None:
            self.p.kill()


def setup_library(tmp_path, n_similar=3):
    db = make_db(tmp_path, n=n_similar + 1)
    cache = tmp_path / "cache"
    base = scene(seed=3)
    for i in range(1, n_similar + 1):
        img = base.copy()
        if i == 2:
            img = cv2.GaussianBlur(img, (0, 0), 2.5)
        if i == 3:
            img = cv2.resize(img[4:-4, 4:-4], (base.shape[1], base.shape[0]))
        write_jpeg(cache / "previews" / "ha" / f"hash{i}.jpg", img)
    write_jpeg(cache / "previews" / "ha" / f"hash{n_similar + 1}.jpg", checker())
    return db, str(cache)


@pytest.fixture
def engine_factory(models_dir):
    made = []

    def make(db, cache, *extra):
        e = Engine(db, cache, models_dir, *extra)
        made.append(e)
        return e

    yield make
    for e in made:
        e.close()


def test_analyze_groups_near_duplicates_and_picks_the_sharp_one(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    assert e.call("analyze", ids=None, mode="auto", foreground=True)["result"]["queued"] == 4
    progress = e.wait(lambda m: m.get("event") == "progress" and m.get("phase") == "analyzing")
    assert progress["total"] == 4 and progress["current"] is not None
    assert e.wait(lambda m: m.get("event") == "groups")["count"] == 1
    con = sqlite3.connect(db)
    members = con.execute("SELECT media_id, best, reason FROM group_members ORDER BY media_id").fetchall()
    assert [m[0] for m in members] == [1, 2, 3]
    best = [m for m in members if m[1] == 1]
    assert len(best) == 1 and best[0][0] != 2  # the blurred copy is never the best
    assert con.execute("SELECT count(*) FROM analysis WHERE status = 'ok'").fetchone()[0] == 4


def test_regroup_only_skips_analysis(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    e.call("analyze", ids=None, mode="regroup", foreground=True)
    msg = e.wait(lambda m: m.get("event") in ("groups", "progress") and m.get("phase") != "grouping")
    assert msg["event"] == "groups"


def test_pause_resume_and_status(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.call("pause")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    time.sleep(1.0)
    st = e.call("status")["result"]
    assert st["state"] == "paused" and st["done"] == 0
    e.call("resume")
    assert e.wait(lambda m: m.get("event") == "groups")["count"] == 1


def test_cancel_stops_the_job(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.call("pause")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.call("cancel")
    e.call("resume")
    time.sleep(1.0)
    assert e.call("status")["result"]["state"] == "idle"
    assert sqlite3.connect(db).execute("SELECT count(*) FROM analysis").fetchone()[0] == 0


def test_skip_marks_files_failed(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache, "--skip", "2,3")
    e.call("status")
    rows = sqlite3.connect(db).execute("SELECT media_id, status, error FROM analysis ORDER BY media_id").fetchall()
    assert rows == [(2, "failed", "engine crashed on this file"), (3, "failed", "engine crashed on this file")]


def test_unreadable_preview_is_recorded_failed(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    (Path(cache) / "previews" / "ha" / "hash4.jpg").write_bytes(b"garbage")
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    row = sqlite3.connect(db).execute("SELECT status FROM analysis WHERE media_id = 4").fetchone()
    assert row == ("failed",)


def test_idle_timeout_exits_cleanly(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache, "--idle-timeout", "1")
    e.wait(lambda m: m.get("event") == "idle", timeout=10)
    assert e.p.wait(timeout=10) == 0


def test_malformed_input_reports_an_error_and_keeps_running(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.send_raw("{not json")
    assert e.wait(lambda m: m.get("event") == "error")["message"]
    assert e.call("status")["result"]["state"] == "idle"
    assert "error" in e.call("nope")


def test_full_mode_never_reprocesses_skipped_files(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache, "--skip", "2")
    e.call("analyze", ids=None, mode="full", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    rows = dict(sqlite3.connect(db).execute("SELECT media_id, status FROM analysis").fetchall())
    assert rows[2] == "failed"
    assert all(rows[i] == "ok" for i in (1, 3, 4))


def test_missing_models_end_the_job_without_failing_photos(tmp_path):
    db, cache = setup_library(tmp_path)
    empty = tmp_path / "no-models"
    empty.mkdir()
    e = Engine(db, cache, str(empty))
    try:
        e.call("analyze", ids=None, mode="auto", foreground=True)
        err = e.wait(lambda m: m.get("event") == "error")
        assert err.get("fatal") is True
        assert e.p.wait(timeout=20) == 3
        assert sqlite3.connect(db).execute("SELECT count(*) FROM analysis").fetchone()[0] == 0
    finally:
        e.close()


def test_a_regroup_request_runs_between_photos_of_a_long_job(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.call("pause")
    e.call("analyze", ids=None, mode="auto", foreground=False)
    e.call("analyze", ids=None, mode="regroup", foreground=True)
    events = []
    e.call("resume")
    while True:
        m = e.wait(lambda m: "event" in m)
        events.append(m)
        if m["event"] == "progress" and m.get("phase") == "analyzing" and m.get("current") is None:
            break
    first_groups = next(i for i, m in enumerate(events) if m["event"] == "groups")
    last_item = max(i for i, m in enumerate(events) if m["event"] == "progress" and m.get("current") is not None)
    assert first_groups < last_item  # regrouped before the analysis finished


def test_a_request_is_answered_before_the_engine_stops_on_missing_models(tmp_path, monkeypatch):
    from picx_engine.server import EXIT_MODELS_BROKEN, Server

    db, cache = setup_library(tmp_path)
    s = Server(db, cache, str(tmp_path / "no-models"), 60, [])
    out = []
    s.emit = out.append
    s.runner.emit = out.append
    submit = s.runner.submit

    def slow_submit(job):  # the job has failed long before its request is answered
        n = submit(job)
        time.sleep(1.5)
        return n

    s.runner.submit = slow_submit
    done = threading.Event()

    def stdin():
        yield json.dumps({"id": 1, "method": "analyze", "params": {"ids": None, "mode": "auto", "foreground": True}})
        done.wait(30)

    monkeypatch.setattr(sys, "stdin", stdin())
    try:
        assert s.serve() == EXIT_MODELS_BROKEN
        assert [m.get("id") or m.get("event") for m in out] == [1, "error"]
    finally:
        done.set()
