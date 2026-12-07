import sqlite3
from pathlib import Path

import numpy as np
import pytest

from picx_engine import ENGINE_MODEL_VERSION
from picx_engine.scoring import Ranked, Signals
from picx_engine.store import Store

SCHEMA = (Path(__file__).parent / "fixtures" / "schema.sql").read_text()


def make_db(tmp_path, n=3, **over):
    db = tmp_path / "library.db"
    con = sqlite3.connect(db)
    con.executescript(SCHEMA)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("INSERT INTO folders (id, path, added_at) VALUES (1, '/lib', 0)")
    for i in range(1, n + 1):
        con.execute(
            "INSERT INTO media (id, folder_id, path, name, kind, size, mtime_ms, content_hash, taken_at, thumb_state, indexed_at)"
            " VALUES (?, 1, ?, ?, ?, 10, 0, ?, ?, ?, 0)",
            (i, f"/lib/{i}.jpg", f"{i}.jpg", over.get("kind", "photo"), f"hash{i}", i * 1000, over.get("thumb", "ready")),
        )
    con.commit()
    con.close()
    return str(db)


SIG = Signals(0, 5.0, 0.8, 0.5, 0, None, None)


def emb(seed):
    v = np.random.default_rng(seed).normal(size=512).astype(np.float32)
    return v / np.linalg.norm(v)


def test_pending_honours_hash_version_full_and_failed(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path / "cache"))
    assert [p.id for p in s.pending(None, False)] == [3, 2, 1]  # newest first
    p = s.pending([1], False)[0]
    assert p.preview_path == str(tmp_path / "cache" / "previews" / "ha" / "hash1.jpg")
    s.save_ok(1, "hash1", SIG, emb(1), 123)
    s.save_failed(2, "hash2", "boom")
    assert [p.id for p in s.pending(None, False)] == [3]
    assert [p.id for p in s.pending(None, True)] == [3, 2, 1]
    s.con.execute("UPDATE analysis SET model_version = ? WHERE media_id = 1", (ENGINE_MODEL_VERSION - 1,))
    s.con.execute("UPDATE media SET content_hash = 'new' WHERE id = 2")
    assert [p.id for p in s.pending(None, False)] == [3, 2, 1]


def test_pending_skips_videos_and_unready_thumbs(tmp_path):
    s = Store(make_db(tmp_path, kind="video"), str(tmp_path))
    assert s.pending(None, False) == []
    other = tmp_path / "b"
    other.mkdir()
    assert Store(make_db(other, thumb="pending"), str(tmp_path)).pending(None, False) == []


def test_save_is_a_noop_for_stale_hash_or_deleted_media(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path))
    s.con.execute("UPDATE media SET content_hash = 'changed' WHERE id = 1")
    s.save_ok(1, "hash1", SIG, emb(1), 1)
    s.con.execute("DELETE FROM media WHERE id = 2")
    s.save_ok(2, "hash2", SIG, emb(2), 2)
    s.save_failed(2, "hash2", "x")
    assert s.con.execute("SELECT count(*) FROM analysis").fetchone()[0] == 0


def test_grouping_inputs_and_replace_groups(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path))
    for i in (1, 2, 3):
        s.save_ok(i, f"hash{i}", Signals(i, 5.0, 0.8, 0.5, 0, None, None), emb(i), i)
    s.con.execute("INSERT INTO group_constraints VALUES (1, 2, 'must_link'), (2, 3, 'cannot_link')")
    s.con.execute("INSERT INTO settings VALUES ('grouping_strictness', 'strict')")
    items, signals, must, cannot, preset = s.grouping_inputs()
    assert sorted(i.id for i in items) == [1, 2, 3]
    assert items[0].emb.shape == (512,) and abs(float(np.linalg.norm(items[0].emb)) - 1) < 1e-4
    assert signals[2].sharpness == 5.0
    assert must == [(1, 2)] and cannot == [(2, 3)] and preset == "strict"
    s.replace_groups([[Ranked(1, 1, True, 0.9, "sharpest"), Ranked(2, 2, False, 0.5, None)]])
    s.replace_groups([[Ranked(2, 1, True, 0.9, "sharpest"), Ranked(3, 2, False, 0.5, None)]])
    rows = s.con.execute("SELECT media_id, best FROM group_members ORDER BY media_id").fetchall()
    assert rows == [(2, 1), (3, 0)]
    assert s.con.execute("SELECT count(*) FROM groups").fetchone()[0] == 1


def test_stack_cover_skips_a_rejected_engine_pick(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path))
    s.con.execute("INSERT INTO review_decisions (media_id, decision, decided_at) VALUES (1, 'reject', 0)")
    s.replace_groups([[Ranked(1, 1, True, 0.9, "sharpest"), Ranked(2, 2, False, 0.5, None), Ranked(3, 3, False, 0.4, None)]])
    assert s.con.execute("SELECT media_id FROM group_best").fetchall() == [(2,)]


def test_unknown_strictness_falls_back_to_normal(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path))
    s.con.execute("INSERT INTO settings VALUES ('grouping_strictness', 'weird')")
    assert s.grouping_inputs()[4] == "normal"


def test_pending_excludes_skipped_ids_and_items_done_since_a_cutoff(tmp_path):
    s = Store(make_db(tmp_path), str(tmp_path / "cache"))
    s.save_ok(3, "hash3", SIG, emb(3), 3)
    s.con.execute("UPDATE analysis SET analyzed_at = 5000 WHERE media_id = 3")
    assert [p.id for p in s.pending(None, True, skip={2})] == [3, 1]
    assert [p.id for p in s.pending(None, True, since=4000)] == [2, 1]  # 3 was re-analysed after the cutoff
    assert [p.id for p in s.pending(None, False, skip={1})] == [2]


def test_group_ids_are_stable_across_regroups(tmp_path):
    s = Store(make_db(tmp_path, n=4), str(tmp_path))
    s.replace_groups([[Ranked(3, 1, True, 1, None), Ranked(4, 2, False, 0, None)]])
    s.replace_groups([[Ranked(1, 1, True, 1, None), Ranked(2, 2, False, 0, None)],
                      [Ranked(3, 1, True, 1, None), Ranked(4, 2, False, 0, None)]])
    rows = dict(s.con.execute("SELECT media_id, group_id FROM group_members").fetchall())
    assert rows[3] == rows[4] == 3  # the 3-4 group keeps its id even though another group was added first
    assert rows[1] == rows[2] == 1


def test_replace_groups_records_the_effective_best_respecting_user_picks(tmp_path):
    s = Store(make_db(tmp_path, n=4), str(tmp_path))
    s.con.execute("INSERT INTO review_decisions VALUES (4, 'best', 10)")
    s.replace_groups([[Ranked(1, 1, True, 1, None), Ranked(2, 2, False, 0, None)],
                      [Ranked(3, 1, True, 1, None), Ranked(4, 2, False, 0, None)]])
    best = dict(s.con.execute("SELECT group_id, media_id FROM group_best").fetchall())
    assert best == {1: 1, 3: 4}
