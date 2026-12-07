"""Collections: which photos belong to each ready-made topic and saved search."""

import threading
import time

import numpy as np

from .matching import MATCH_MIN, match, rival_fits, topics
from .store import Store

# One at a time: a slow refresh must not overwrite the result of a newer one.
_lock = threading.Lock()


def refresh(store: Store) -> None:
    """Recompute every collection's photos. Names, hidden state and what the user took out are theirs: untouched."""
    with _lock:
        now = int(time.time() * 1000)
        store.con.executemany(
            "INSERT OR IGNORE INTO collections (kind, key, name, created_at) VALUES ('topic', ?, ?, ?)",
            [(t.key, t.name, now) for t in topics()],
        )
        by_key = {t.key: t for t in topics()}
        ids, images = store.embeddings()
        fits = rival_fits(images) if len(ids) else None
        rows: list[tuple[int, int, float]] = []
        for cid, key, emb in store.con.execute("SELECT id, key, embedding FROM collections").fetchall():
            t = by_key.get(key)
            q = t.vec if t else np.frombuffer(emb, "<f4") if emb else None
            if q is None or not len(ids):
                continue
            s = match(images, q, fits=fits)
            rows += [(cid, int(ids[j]), float(s[j])) for j in np.flatnonzero(s >= (t.min if t else MATCH_MIN))]
        store.con.execute("BEGIN IMMEDIATE")
        try:
            store.con.execute("DELETE FROM collection_items")
            store.con.executemany(
                "INSERT INTO collection_items (collection_id, media_id, score) SELECT ?, ?, ?"
                " WHERE EXISTS (SELECT 1 FROM media WHERE id = ?) AND EXISTS (SELECT 1 FROM collections WHERE id = ?)",
                [(c, m, s, m, c) for c, m, s in rows],
            )
            store.con.execute("COMMIT")
        except Exception:
            store.con.execute("ROLLBACK")
            raise
