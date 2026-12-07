"""SQLite access for the engine. Main owns the schema; the engine writes analysis and groups only."""

import os
import sqlite3
import time
from typing import NamedTuple

import numpy as np

from . import ENGINE_MODEL_VERSION
from .faces import FACE_VERSION, FoundFace
from .grouping import PRESETS, Item
from .scoring import Ranked, Signals

CHUNK = 500


class Pending(NamedTuple):
    id: int
    content_hash: str
    preview_path: str


class Store:
    def __init__(self, db_path: str, cache_dir: str):
        self.cache_dir = cache_dir
        self.con = sqlite3.connect(db_path, timeout=10, isolation_level=None, check_same_thread=False)
        self.con.execute("PRAGMA foreign_keys = ON")
        self.con.execute("PRAGMA busy_timeout = 10000")

    def close(self) -> None:
        self.con.close()

    def preview_path(self, content_hash: str) -> str:
        return os.path.join(self.cache_dir, "previews", content_hash[:2], f"{content_hash}.jpg")

    def pending(
        self, ids: list[int] | None, full: bool, skip: set[int] | None = None, since: int | None = None
    ) -> list[Pending]:
        """Photos to analyse. `skip`: ids that crashed the engine; `since`: in full mode, leave out items
        already re-analysed at or after this time (ms), so a restarted full run resumes instead of starting over."""
        base = (
            "SELECT m.id, m.content_hash FROM media m LEFT JOIN analysis a ON a.media_id = m.id "
            "WHERE m.kind = 'photo' AND m.status = 'ok' AND m.thumb_state = 'ready'"
        )
        if not full:
            base += " AND (a.media_id IS NULL OR a.content_hash != m.content_hash OR a.model_version != ?)"
        params: list = [] if full else [ENGINE_MODEL_VERSION]
        if full and since is not None:
            base += " AND NOT (a.media_id IS NOT NULL AND a.content_hash = m.content_hash AND a.analyzed_at >= ?)"
            params.append(int(since))
        rows: list[tuple[int, str]] = []
        if ids is None:
            rows = self.con.execute(base + " ORDER BY m.taken_at DESC, m.id", params).fetchall()
        else:
            for i in range(0, len(ids), CHUNK):
                chunk = ids[i : i + CHUNK]
                q = base + f" AND m.id IN ({','.join('?' * len(chunk))})"
                rows += self.con.execute(q, params + chunk).fetchall()
            rows.sort(key=lambda r: r[0])
        skip = skip or set()
        return [Pending(i, h, self.preview_path(h)) for i, h in rows if i not in skip]

    def _write(self, media_id: int, content_hash: str, values: dict) -> None:
        cols = ["media_id", "content_hash", "model_version", "analyzed_at", *values]
        vals = [media_id, content_hash, ENGINE_MODEL_VERSION, int(time.time() * 1000), *values.values()]
        self.con.execute(
            f"INSERT OR REPLACE INTO analysis ({', '.join(cols)}) "
            f"SELECT {', '.join('?' * len(vals))} WHERE EXISTS (SELECT 1 FROM media WHERE id = ? AND content_hash = ?)",
            [*vals, media_id, content_hash],
        )

    def save_ok(self, media_id: int, content_hash: str, sig: Signals, emb: np.ndarray, phash: int) -> None:
        self._write(media_id, content_hash, {
            "status": "ok", "error": None, "embedding": np.asarray(emb, "<f4").tobytes(), "phash": int(phash),
            "sharpness": sig.sharpness, "exposure": sig.exposure, "aesthetic": sig.aesthetic, "faces": sig.faces,
            "eyes_open": sig.eyes_open, "face_sharpness": sig.face_sharpness,
        })

    def save_failed(self, media_id: int, content_hash: str, error: str) -> None:
        self._write(media_id, content_hash, {"status": "failed", "error": error[:500]})

    def grouping_inputs(self):
        rows = self.con.execute(
            "SELECT m.id, m.taken_at, a.phash, a.embedding, a.sharpness, a.exposure, a.aesthetic, a.faces, a.eyes_open,"
            " a.face_sharpness FROM analysis a JOIN media m ON m.id = a.media_id"
            " WHERE a.status = 'ok' AND a.content_hash = m.content_hash AND a.model_version = ?"
            " AND m.status != 'missing' AND m.kind = 'photo'",
            (ENGINE_MODEL_VERSION,),
        ).fetchall()
        items, signals = [], {}
        for r in rows:
            items.append(Item(r[0], r[1], r[2], np.frombuffer(r[3], dtype="<f4")))
            signals[r[0]] = Signals(r[0], r[4], r[5], r[6], r[7] or 0, r[8], r[9])
        cons = self.con.execute("SELECT media_a, media_b, kind FROM group_constraints").fetchall()
        must = [(a, b) for a, b, k in cons if k == "must_link"]
        cannot = [(a, b) for a, b, k in cons if k == "cannot_link"]
        row = self.con.execute("SELECT value FROM settings WHERE key = 'grouping_strictness'").fetchone()
        preset = row[0] if row and row[0] in PRESETS else "normal"
        return items, signals, must, cannot, preset

    def embeddings(self) -> tuple[np.ndarray, np.ndarray]:
        """Ids and embeddings of the photos whose analysis is up to date."""
        rows = self.con.execute(
            "SELECT m.id, a.embedding FROM analysis a JOIN media m ON m.id = a.media_id"
            " WHERE a.status = 'ok' AND a.embedding IS NOT NULL AND a.content_hash = m.content_hash AND a.model_version = ?"
            " AND m.status != 'missing' AND m.kind = 'photo' ORDER BY m.id",
            (ENGINE_MODEL_VERSION,),
        ).fetchall()
        ids = np.array([r[0] for r in rows], np.int64)
        return ids, np.frombuffer(b"".join(r[1] for r in rows), "<f4").reshape(len(rows), 512)

    def embeddings_stamp(self) -> tuple:
        """Changes whenever embeddings() would."""
        return self.con.execute(
            "SELECT count(*), coalesce(sum(m.id), 0), coalesce(max(a.analyzed_at), 0), coalesce(sum(a.analyzed_at), 0)"
            " FROM analysis a JOIN media m ON m.id = a.media_id"
            " WHERE a.status = 'ok' AND a.embedding IS NOT NULL AND a.content_hash = m.content_hash AND a.model_version = ?"
            " AND m.status != 'missing' AND m.kind = 'photo'",
            (ENGINE_MODEL_VERSION,),
        ).fetchone()

    def find_people(self) -> bool:
        """Whether the user turned People on. Off: nothing about faces is read or written."""
        row = self.con.execute("SELECT value FROM settings WHERE key = 'find_people'").fetchone()
        return row is not None and row[0] == "1"

    def pending_faces(self) -> list[Pending]:
        """Photos with faces that haven't been scanned for who they are."""
        if not self.find_people():
            return []
        rows = self.con.execute(
            "SELECT m.id, m.content_hash FROM media m JOIN analysis a ON a.media_id = m.id AND a.content_hash = m.content_hash"
            " LEFT JOIN face_scans f ON f.media_id = m.id"
            " WHERE m.kind = 'photo' AND m.status = 'ok' AND a.status = 'ok' AND a.faces > 0 AND m.thumb_state = 'ready'"
            " AND (f.media_id IS NULL OR f.content_hash != m.content_hash OR f.version != ?) ORDER BY m.taken_at DESC, m.id",
            (FACE_VERSION,),
        ).fetchall()
        return [Pending(i, h, self.preview_path(h)) for i, h in rows]

    def save_faces(self, media_id: int, content_hash: str, faces: list[FoundFace]) -> bool:
        """Replace a photo's faces. False, and nothing written, if People was turned off or the file changed meanwhile."""
        self.con.execute("BEGIN IMMEDIATE")
        try:
            same = self.con.execute("SELECT 1 FROM media WHERE id = ? AND content_hash = ?", (media_id, content_hash)).fetchone()
            ok = bool(same) and self.find_people()
            if ok:
                self.con.execute("DELETE FROM faces WHERE media_id = ?", (media_id,))
                self.con.executemany(
                    "INSERT INTO faces (media_id, content_hash, x, y, w, h, quality, clear, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    [(media_id, content_hash, *f.box, f.quality, int(f.clear), np.asarray(f.vec, "<f4").tobytes()) for f in faces],
                )
                self.con.execute("INSERT OR REPLACE INTO face_scans VALUES (?, ?, ?)", (media_id, content_hash, FACE_VERSION))
            self.con.execute("COMMIT")
            return ok
        except Exception:
            self.con.execute("ROLLBACK")
            raise

    def unanalyzed(self) -> int:
        """Photos that will be analyzed but are not yet (failed ones don't count)."""
        return self.con.execute(
            "SELECT count(*) FROM media m LEFT JOIN analysis a ON a.media_id = m.id"
            " WHERE m.kind = 'photo' AND m.status = 'ok' AND m.thumb_state IN ('pending', 'ready')"
            " AND (a.media_id IS NULL OR a.content_hash != m.content_hash OR a.model_version != ?)",
            (ENGINE_MODEL_VERSION,),
        ).fetchone()[0]

    def replace_groups(self, groups: list[list[Ranked]]) -> None:
        now = int(time.time() * 1000)
        self.con.execute("BEGIN IMMEDIATE")
        try:
            self.con.execute("DELETE FROM groups")
            for members in groups:
                # Stable identity: a group's id is its lowest member id, so ids are not reused for other photos.
                gid = min(m.id for m in members)
                self.con.execute("INSERT INTO groups (id, created_at) VALUES (?, ?)", (gid, now))
                self.con.executemany(
                    "INSERT INTO group_members (media_id, group_id, rank, best, score, reason)"
                    " SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM media WHERE id = ?)",
                    [(m.id, gid, m.rank, int(m.best), m.score, m.reason, m.id) for m in members],
                )
            # Effective best (stack cover): the user's latest "best" in the group, else the engine's pick,
            # else the top-ranked member — skipping rejected photos while any member isn't rejected.
            self.con.execute(
                "INSERT INTO group_best (group_id, media_id) "
                "SELECT g.id, coalesce("
                " (SELECT gm.media_id FROM group_members gm JOIN review_decisions rd ON rd.media_id = gm.media_id"
                "  WHERE gm.group_id = g.id AND rd.decision = 'best' ORDER BY rd.decided_at DESC, gm.media_id LIMIT 1),"
                " (SELECT gm.media_id FROM group_members gm WHERE gm.group_id = g.id AND gm.best = 1 AND NOT EXISTS"
                "   (SELECT 1 FROM review_decisions rd WHERE rd.media_id = gm.media_id AND rd.decision = 'reject') LIMIT 1),"
                " (SELECT gm.media_id FROM group_members gm WHERE gm.group_id = g.id AND NOT EXISTS"
                "   (SELECT 1 FROM review_decisions rd WHERE rd.media_id = gm.media_id AND rd.decision = 'reject')"
                "   ORDER BY gm.rank LIMIT 1),"
                " (SELECT media_id FROM group_members WHERE group_id = g.id AND best = 1 LIMIT 1),"
                " (SELECT media_id FROM group_members WHERE group_id = g.id ORDER BY rank LIMIT 1)) "
                "FROM groups g WHERE EXISTS (SELECT 1 FROM group_members WHERE group_id = g.id)"
            )
            self.con.execute("COMMIT")
        except Exception:
            self.con.execute("ROLLBACK")
            raise
