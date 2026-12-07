import shutil
import sqlite3
from pathlib import Path

import cv2
import numpy as np

from picx_engine import MODEL_FILES
from picx_engine.faces import FACE_MODEL, FoundFace
from picx_engine.imaging import load_preview
from picx_engine.store import Store
from test_faces import FACE
from test_server import Engine, engine_factory, setup_library  # noqa: F401 — fixture
from test_store import make_db
from helpers import write_jpeg


def face(seed=0, clear=True):
    v = np.random.default_rng(seed).normal(size=128).astype(np.float32)
    return FoundFace((0.1, 0.2, 0.3, 0.4), 0.9, clear, v / np.linalg.norm(v))


def library(tmp_path, faces=(1, 0, 2), on=True):
    s = Store(make_db(tmp_path, n=len(faces)), str(tmp_path / "cache"))
    for i, n in enumerate(faces, 1):
        s.con.execute(
            "INSERT INTO analysis (media_id, content_hash, model_version, status, faces, analyzed_at) VALUES (?, ?, 1, 'ok', ?, 0)",
            (i, f"hash{i}", n),
        )
    turn(s, on)
    return s


def turn(s, on):
    s.con.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('find_people', ?)", ("1" if on else "0",))


def count(s, table):
    return s.con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]


def pending(s):
    return sorted(p.id for p in s.pending_faces())


def test_only_photos_with_faces_not_scanned_yet(tmp_path):
    s = library(tmp_path)
    assert pending(s) == [1, 3]
    assert s.save_faces(1, "hash1", [face()])
    assert s.save_faces(3, "hash3", [])  # SFace's detector found none after all: don't try again
    assert pending(s) == []
    s.con.execute("UPDATE media SET content_hash = 'new' WHERE id = 1")
    s.con.execute("UPDATE analysis SET content_hash = 'new' WHERE media_id = 1")
    assert pending(s) == [1]
    s.save_faces(1, "new", [face(1), face(2)])
    assert count(s, "faces") == 2  # the old file's face went
    s.con.execute("UPDATE face_scans SET version = 0 WHERE media_id = 3")
    assert pending(s) == [3]


def test_off_means_nothing_to_scan_and_nothing_written(tmp_path):
    s = library(tmp_path, on=False)
    assert pending(s) == []
    turn(s, True)
    assert pending(s) == [1, 3]
    turn(s, False)  # turned off while a photo was being read
    assert not s.save_faces(1, "hash1", [face()])
    assert count(s, "faces") == count(s, "face_scans") == 0
    s.con.execute("DELETE FROM settings")
    assert pending(s) == []


def test_a_photo_replaced_meanwhile_is_not_saved(tmp_path):
    s = library(tmp_path)
    assert not s.save_faces(1, "other", [face()])
    assert count(s, "faces") == 0


def astronauts(tmp_path, on=True):
    """A library of three photos of one face, plus one without."""
    db, cache = setup_library(tmp_path)
    img = load_preview(str(FACE))
    for i, v in enumerate((img, img[:, ::-1].copy(), cv2.resize(img, (700, 700))), 1):
        write_jpeg(Path(cache) / "previews" / "ha" / f"hash{i}.jpg", v)
    con = sqlite3.connect(db)
    con.execute("INSERT INTO settings (key, value) VALUES ('find_people', ?)", ("1" if on else "0",))
    con.commit()
    con.close()
    return db, cache


def rows(db, sql):
    return sqlite3.connect(db, timeout=10).execute(sql).fetchall()


def test_an_analysis_finds_faces_when_on(tmp_path, engine_factory):  # noqa: F811
    db, cache = astronauts(tmp_path)
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "progress" and m.get("phase") == "people" and m.get("current") is not None)
    e.wait(lambda m: m.get("event") == "groups")
    assert [r[0] for r in rows(db, "SELECT media_id FROM faces ORDER BY 1")] == [1, 2, 3]


def test_off_by_choice_leaves_no_trace(tmp_path, engine_factory):  # noqa: F811
    db, cache = astronauts(tmp_path, on=False)
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    for t in ("faces", "face_scans", "people", "person_faces"):
        assert rows(db, f"SELECT count(*) FROM {t}") == [(0,)]


def test_without_the_face_model_the_rest_works(tmp_path, models_dir):
    some = tmp_path / "models"
    some.mkdir()
    for f in MODEL_FILES.values():
        shutil.copy(Path(models_dir) / f, some / f)
    assert FACE_MODEL not in MODEL_FILES.values()
    db, cache = astronauts(tmp_path)
    e = Engine(db, cache, str(some))
    try:
        e.call("analyze", ids=None, mode="auto", foreground=True)
        e.wait(lambda m: m.get("event") == "groups")
        assert rows(db, "SELECT count(*) FROM analysis WHERE status = 'ok'") == [(4,)]
        assert rows(db, "SELECT count(*) FROM face_scans") == [(0,)]
    finally:
        e.close()


def test_a_bad_photo_does_not_stop_the_others(tmp_path, monkeypatch):
    from picx_engine import runner as R

    s = library(tmp_path, faces=(1, 1, 1))
    img = load_preview(str(FACE))
    for i in (1, 3):
        write_jpeg(tmp_path / "cache" / "previews" / "ha" / f"hash{i}.jpg", img)
    seen = []
    r = R.Runner(s, s, str(Path(__file__).resolve().parent.parent / "models"), seen.append)
    assert r._find_faces()
    assert [x[0] for x in s.con.execute("SELECT media_id FROM faces ORDER BY 1")] == [1, 3]
    assert pending(s) == [2]  # no preview to look at yet: tried again next time
    s.con.execute("UPDATE media SET thumb_state = 'pending' WHERE id = 2")
    assert pending(s) == []
    r.cancelled = True
    s.con.execute("DELETE FROM face_scans")
    assert not r._find_faces()


def test_check_faces_for_the_packaged_app(tmp_path, engine_factory):  # noqa: F811
    e = engine_factory(*setup_library(tmp_path))
    assert e.call("check_faces", photo=str(FACE))["result"] == {"faces": 1}


def test_a_photo_that_crashed_the_face_scan_keeps_its_analysis(tmp_path, engine_factory):  # noqa: F811
    db, cache = astronauts(tmp_path)
    e = engine_factory(db, cache)
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    e.close()
    con = sqlite3.connect(db)
    con.execute("DELETE FROM face_scans")
    con.execute("DELETE FROM faces")
    con.commit()
    con.close()
    e = engine_factory(db, cache, "--skip-faces", "2")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    assert rows(db, "SELECT status FROM analysis WHERE media_id = 2") == [("ok",)]
    assert [r[0] for r in rows(db, "SELECT media_id FROM faces ORDER BY 1")] == [1, 3]


def test_people_can_be_left_out_for_a_session(tmp_path, engine_factory):  # noqa: F811
    db, cache = astronauts(tmp_path)
    e = engine_factory(db, cache, "--no-people")
    e.call("analyze", ids=None, mode="auto", foreground=True)
    e.wait(lambda m: m.get("event") == "groups")
    assert rows(db, "SELECT count(*) FROM faces") == [(0,)]
