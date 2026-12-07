import sqlite3
import time

import numpy as np

from picx_engine import matching
from picx_engine.collections import refresh
from picx_engine.matching import topics
from picx_engine.store import Store
from test_store import SIG, make_db


def unit(v):
    return v / np.linalg.norm(v)


def photo_of(*keys):
    t = {x.key: x.vec for x in topics()}
    return unit(matching.bank().mean(0) + sum(t[k] for k in keys)).astype(np.float32)


def library(tmp_path, *embs):
    db = make_db(tmp_path, n=len(embs))
    s = Store(db, str(tmp_path / "cache"))
    for i, e in enumerate(embs, 1):
        s.save_ok(i, f"hash{i}", SIG, e, i)
    return s


def members(s):
    out = {}
    for key, mid in s.con.execute(
        "SELECT coalesce(c.key, c.query), ci.media_id FROM collection_items ci JOIN collections c ON c.id = ci.collection_id ORDER BY 1, 2"
    ):
        out.setdefault(key, []).append(mid)
    return out


def test_photos_land_in_their_topics_and_can_be_in_several(tmp_path):
    s = library(tmp_path, photo_of("dogs"), photo_of("birthdays", "desserts"), photo_of("dogs"))
    refresh(s)
    m = members(s)
    assert m["dogs"] == [1, 3]
    assert 2 in m["birthdays"] and 2 in m["desserts"]
    assert s.con.execute("SELECT count(*) FROM collections WHERE kind = 'topic'").fetchone()[0] == len(topics())
    refresh(s)
    assert members(s) == m


def test_renames_hiding_and_removed_photos_survive(tmp_path):
    s = library(tmp_path, photo_of("dogs"))
    refresh(s)
    s.con.execute("UPDATE collections SET name = 'Rex', hidden = 1 WHERE key = 'dogs'")
    s.con.execute("INSERT INTO collection_excluded SELECT id, 1 FROM collections WHERE key = 'dogs'")
    refresh(s)
    assert s.con.execute("SELECT name, hidden FROM collections WHERE key = 'dogs'").fetchone() == ("Rex", 1)
    assert s.con.execute("SELECT count(*) FROM collection_excluded").fetchone()[0] == 1


def test_a_saved_search_fills(tmp_path):
    s = library(tmp_path, photo_of("trains"), photo_of("cats"))
    vec = next(t.vec for t in topics() if t.key == "cats")
    s.con.execute(
        "INSERT INTO collections (kind, name, query, embedding, created_at) VALUES ('search', 'Kitties', 'kitty', ?, 0)",
        (np.asarray(vec, "<f4").tobytes(),),
    )
    refresh(s)
    assert members(s)["kitty"] == [2]


def test_changed_missing_and_unknown_are_left_out(tmp_path):
    s = library(tmp_path, photo_of("dogs"), photo_of("dogs"), photo_of("dogs"))
    refresh(s)
    s.con.execute("UPDATE media SET content_hash = 'new' WHERE id = 1")
    s.con.execute("UPDATE media SET status = 'missing' WHERE id = 2")
    s.con.execute("INSERT INTO collections (id, kind, key, name, created_at) VALUES (999, 'topic', 'dropped', 'Dropped', 0)")
    s.con.execute("INSERT INTO collection_items VALUES (999, 3, 1.0)")
    refresh(s)
    assert members(s)["dogs"] == [3]
    assert "dropped" not in members(s)


def test_an_empty_library_is_fine(tmp_path):
    s = Store(make_db(tmp_path, n=2), str(tmp_path))
    refresh(s)
    assert members(s) == {}


def test_50k_photos_search_quickly():
    rng = np.random.default_rng(1)
    x = rng.normal(size=(50_000, 512)).astype(np.float32)
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    q = topics()[0].vec
    matching.match(x[:10], q)
    t = time.time()
    matching.match(x, q)
    assert time.time() - t < 5.0  # 0.2 s on a laptop (the target is 1 s); CI machines are slow and shared
