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
    end = time.time() + 30  # a job cancelled while it loads the models stops after loading them
    while (state := e.call("status")["result"]["state"]) != "idle" and time.time() < end:
        time.sleep(0.1)
    assert state == "idle"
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


def put_embedding(db, media_id, vec):
    con = sqlite3.connect(db, timeout=10)
    con.execute(
        "INSERT OR REPLACE INTO analysis (media_id, content_hash, model_version, status, embedding, phash, sharpness, exposure, aesthetic, faces, analyzed_at)"
        " VALUES (?, ?, 1, 'ok', ?, ?, 1, 1, 1, 0, ?)",
        (media_id, f"hash{media_id}", np.asarray(vec, "<f4").tobytes(), media_id, time.time() * 1000),
    )
    con.commit()
    con.close()


def dog_photo():
    from picx_engine.matching import bank, topics

    v = bank().mean(0) + next(t.vec for t in topics() if t.key == "dogs")
    return v / np.linalg.norm(v)


def test_search_finds_photos_by_content(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    put_embedding(db, 2, dog_photo())
    e = engine_factory(db, cache)
    r = e.call("search", text="dog")["result"]
    assert [h[0] for h in r["hits"]] == [2]
    assert r["unanalyzed"] == 3
    put_embedding(db, 3, dog_photo())  # analyzed since the last search
    assert sorted(h[0] for h in e.call("search", text="dog")["result"]["hits"]) == [2, 3]
    con = sqlite3.connect(db, timeout=10)
    con.execute("UPDATE media SET status = 'missing' WHERE id = 2")
    con.commit()
    assert [h[0] for h in e.call("search", text="dog")["result"]["hits"]] == [3]


def test_search_answers_while_a_job_is_paused_or_running(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    e = engine_factory(db, cache)
    e.call("pause")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    assert "hits" in e.call("search", text="dog")["result"]
    e.call("resume")
    assert "hits" in e.call("search", text="🎂 " * 300)["result"]
    e.wait(lambda m: m.get("event") == "groups")


def test_embed_returns_the_vector(tmp_path, engine_factory):
    import base64

    e = engine_factory(*setup_library(tmp_path))
    v = np.frombuffer(base64.b64decode(e.call("embed", text="beach")["result"]["embedding"]), "<f4")
    assert v.shape == (512,) and abs(np.linalg.norm(v) - 1) < 1e-3


def test_a_missing_text_model_only_stops_content_search(tmp_path, models_dir):
    import shutil

    from picx_engine import MODEL_FILES

    some = tmp_path / "models"
    some.mkdir()
    for f in MODEL_FILES.values():
        shutil.copy(Path(models_dir) / f, some / f)
    db, cache = setup_library(tmp_path)
    e = Engine(db, cache, str(some))
    try:
        assert e.call("search", text="dog")["error"].startswith("TextUnavailable")
        assert e.call("refresh_collections")["result"] == {}
        e.call("analyze", ids=None, mode="auto", foreground=True)
        assert e.wait(lambda m: m.get("event") == "groups")["count"] == 1
    finally:
        e.close()


def test_an_analysis_fills_the_topics(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    for i in range(1, 5):
        put_embedding(db, i, dog_photo())
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="regroup", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    n = sqlite3.connect(db).execute(
        "SELECT count(*) FROM collection_items ci JOIN collections c ON c.id = ci.collection_id WHERE c.key = 'dogs'"
    ).fetchone()[0]
    assert n == 4


def test_requests_keep_the_engine_from_idling_out(tmp_path, engine_factory):
    e = engine_factory(*setup_library(tmp_path), "--idle-timeout", "6")
    for _ in range(5):
        e.call("status")
        time.sleep(2)
    assert e.p.poll() is None
    assert e.p.wait(timeout=20) == 0


def test_accents_and_emoji_arrive_whatever_the_systems_encoding(tmp_path, models_dir):
    """Windows gives Python a one-byte encoding for piped input; picx always sends UTF-8."""
    import os

    db, cache = setup_library(tmp_path)

    def ask(encoding):
        p = subprocess.Popen(
            [sys.executable, "-m", "picx_engine", "--db", db, "--cache-dir", cache, "--models", models_dir],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env={**os.environ, "PYTHONIOENCODING": encoding},
        )
        msgs = [{"id": i, "method": "embed", "params": {"text": t}} for i, t in enumerate(["Ánh 🎂 café", "beach"], 1)]
        out, _ = p.communicate("".join(json.dumps(m, ensure_ascii=False) + "\n" for m in msgs).encode("utf-8"), timeout=60)
        return [json.loads(line)["result"]["embedding"] for line in out.decode().splitlines()]

    utf8 = ask("utf-8")
    assert len(utf8) == 2
    assert ask("cp1252") == utf8


def _identity_model(path):
    import onnx
    from onnx import TensorProto, helper

    x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, "H", "W", 3])
    y = helper.make_tensor_value_info("y", TensorProto.FLOAT, None)
    m = helper.make_model(helper.make_graph([helper.make_node("Identity", ["x"], ["y"])], "t", [x], [y]), opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return str(path)


RECIPE = {"layout": "nhwc", "range": "0..1", "channels": "rgb", "multiple": 8, "fixed": None, "maxSide": 8000}


def test_stylize_while_analysing(tmp_path, engine_factory):
    db, cache = setup_library(tmp_path)
    write_jpeg(tmp_path / "photo.jpg", checker())
    model = _identity_model(tmp_path / "m.onnx")
    e = engine_factory(db, cache)
    e.call("pause")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    r = e.call("stylize", photo=str(tmp_path / "photo.jpg"), model=model, recipe=RECIPE, out=str(tmp_path / "o.png"))
    assert r["result"]["width"] > 0 and (tmp_path / "o.png").exists()
    bad = e.call("stylize", photo=str(tmp_path / "photo.jpg"), model=str(tmp_path / "nope.onnx"), recipe=RECIPE, out=str(tmp_path / "x.png"))
    assert "model" in bad["error"]
    e.call("resume")
    e.wait(lambda m: m.get("event") == "groups")


def test_stylize_keeps_the_engine_from_idling_out(tmp_path, engine_factory):
    from PIL import Image

    db, cache = setup_library(tmp_path)
    Image.fromarray(np.random.default_rng(0).integers(0, 256, (5000, 5000, 3), dtype=np.uint8)).save(tmp_path / "big.png")
    model = _identity_model(tmp_path / "m.onnx")
    e = engine_factory(db, cache, "--idle-timeout", "1")
    started = time.time()
    r = e.call("stylize", photo=str(tmp_path / "big.png"), model=model, recipe=RECIPE, out=str(tmp_path / "o.png"))
    assert time.time() - started > 1.5, "the photo should take longer than the idle timeout"
    assert r["result"] == {"width": 5000, "height": 5000}
    e.wait(lambda m: m.get("event") == "idle", timeout=10)
