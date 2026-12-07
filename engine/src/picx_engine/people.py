"""Who's who: joins new faces to the people already known, or starts new people. Never reshuffles existing ones."""

import threading
import time

import numpy as np

from .store import Store

# Set by scripts/eval_people.py; see docs/people-quality.md.
JOIN_MIN = 0.48  # how alike two faces must be to be one person
JOIN_MARGIN = 0.05  # how much better a face must fit that person than anyone else

BEST_OF = 3  # a face's fit to a person: the mean of this many best matches
EXEMPLARS = 60  # clearest faces compared per person
MAX_ROUNDS = 10
CLUSTER_MAX = 8000  # faces of nobody yet compared with each other at once (memory)

_lock = threading.Lock()


def cluster(vecs: np.ndarray, photo: np.ndarray, join_min: float) -> list[list[int]]:
    """Average-linkage groups of faces at least `join_min` alike on average, never two from one photo.

    Nearest-neighbour chain: a group whose best neighbour is below the limit can never reach it later, so it is done.
    """
    n = len(vecs)
    sim = (vecs @ vecs.T).astype(np.float32)
    sim[photo[:, None] == photo[None, :]] = -np.inf  # covers the diagonal
    members: dict[int, list[int]] = {i: [i] for i in range(n)}
    size = np.ones(n)
    done: list[list[int]] = []
    chain: list[int] = []
    while members:
        if not chain:
            chain.append(next(iter(members)))
        a = chain[-1]
        row = sim[a]
        b = int(np.argmax(row))
        if len(chain) > 1 and row[chain[-2]] >= row[b]:
            b = chain[-2]
        if row[b] < join_min:
            done.append(members.pop(a))
            sim[a, :] = sim[:, a] = -np.inf
            chain.clear()
        elif len(chain) > 1 and b == chain[-2]:
            del chain[-2:]
            merged = (size[a] * sim[a] + size[b] * sim[b]) / (size[a] + size[b])
            merged[a] = -np.inf
            sim[a, :] = sim[:, a] = merged
            sim[b, :] = sim[:, b] = -np.inf
            size[a] += size[b]
            members[a] += members.pop(b)
        else:
            chain.append(b)
    return done


def decide(
    vecs: np.ndarray, photo: np.ndarray, clear: np.ndarray, quality: np.ndarray, person: np.ndarray,
    excluded: set[tuple[int, int]], join_min: float = JOIN_MIN, margin: float = JOIN_MARGIN,
) -> tuple[dict[int, int], list[list[int]]]:
    """Which unassigned faces (person 0) join which person, and which start new people. Indexes are into the arrays."""
    person = person.copy()
    joins: dict[int, int] = {}
    order = np.argsort(-quality, kind="stable")
    taken = {(int(p), int(m)) for p, m in zip(person, photo) if p} | excluded
    for _ in range(MAX_ROUNDS):
        free = [i for i in order if not person[i]]
        ids = [int(p) for p in np.unique(person) if p]
        if not free or not ids:
            break
        fit = np.empty((len(free), len(ids)), np.float32)
        by_person: dict[int, list[int]] = {p: [] for p in ids}
        for i in order:  # best first
            if person[i]:
                by_person[int(person[i])].append(int(i))
        for c, p in enumerate(ids):
            own = [i for i in by_person[p] if clear[i]][:EXEMPLARS] or by_person[p][:EXEMPLARS]
            s = vecs[free] @ vecs[own].T
            k = min(BEST_OF, len(own))
            fit[:, c] = np.partition(s, -k, axis=1)[:, -k:].mean(1)
        if excluded:  # the user said it isn't them: who else?
            column = {p: c for c, p in enumerate(ids)}
            rows_of: dict[int, list[int]] = {}
            for r, i in enumerate(free):
                rows_of.setdefault(int(photo[i]), []).append(r)
            for p, m in excluded:
                if p in column:
                    fit[rows_of.get(m, []), column[p]] = -1.0
        any_joined = False
        best = fit.argmax(axis=1)
        # Best fit first: of two alike faces in one photo, the one more like the person is theirs.
        for r in np.argsort(-fit[np.arange(len(free)), best], kind="stable"):
            i, c = free[r], int(best[r])
            second = float(np.delete(fit[r], c).max()) if len(ids) > 1 else -1.0
            p, m = ids[c], int(photo[i])
            if fit[r, c] >= join_min and fit[r, c] - second >= margin and (p, m) not in taken:
                joins[int(i)] = person[i] = p
                taken.add((p, m))
                any_joined = True
        if not any_joined:
            break
    rest = np.array([i for i in order if not person[i] and clear[i]][:CLUSTER_MAX], int)
    new = [[int(rest[k]) for k in g] for g in cluster(vecs[rest], photo[rest], join_min)] if len(rest) > 1 else []
    return joins, [g for g in new if len(g) > 1]


def assign(store: Store) -> None:
    """Bring people up to date with the faces found so far, if the user turned People on."""
    with _lock:
        while _assign_once(store):
            pass  # new people were started: unclear faces may fit them


def _assign_once(store: Store) -> bool:
    con = store.con
    if not store.find_people():
        return False
    con.execute(
        "DELETE FROM faces WHERE NOT EXISTS (SELECT 1 FROM media m WHERE m.id = faces.media_id AND m.content_hash = faces.content_hash)"
    )
    con.execute(
        "DELETE FROM people WHERE name IS NULL AND NOT hidden"
        " AND NOT EXISTS (SELECT 1 FROM person_faces pf WHERE pf.person_id = people.id)"
        " AND NOT EXISTS (SELECT 1 FROM person_excluded px WHERE px.person_id = people.id)"
    )
    rows = con.execute(
        "SELECT f.id, f.media_id, f.clear, f.quality, f.embedding, coalesce(pf.person_id, 0) FROM faces f"
        " JOIN media m ON m.id = f.media_id LEFT JOIN person_faces pf ON pf.face_id = f.id WHERE m.status != 'missing' ORDER BY f.id"
    ).fetchall()
    if not any(r[5] == 0 for r in rows):
        return False
    vecs = np.frombuffer(b"".join(r[4] for r in rows), "<f4").reshape(len(rows), 128)
    joins, new = decide(
        vecs, np.array([r[1] for r in rows]), np.array([bool(r[2]) for r in rows]), np.array([r[3] for r in rows]),
        np.array([r[5] for r in rows]), set(con.execute("SELECT person_id, media_id FROM person_excluded").fetchall()),
    )
    # The user may have merged people, taken photos out or turned People off meanwhile: check each as it is written.
    put = (
        "INSERT OR IGNORE INTO person_faces (face_id, person_id) SELECT f.id, p.id FROM faces f, people p WHERE f.id = ? AND p.id = ?"
        " AND NOT EXISTS (SELECT 1 FROM person_excluded x WHERE x.person_id = p.id AND x.media_id = f.media_id)"
    )
    con.execute("BEGIN IMMEDIATE")
    try:
        if not store.find_people():
            con.execute("ROLLBACK")
            return False
        con.executemany(put, [(rows[i][0], p) for i, p in joins.items()])
        for g in new:
            pid = con.execute("INSERT INTO people (created_at) VALUES (?)", (int(time.time() * 1000),)).lastrowid
            con.executemany(put, [(rows[i][0], pid) for i in g])
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise
    return bool(new)
