"""Similarity grouping: near-duplicates (pHash) and same-scene shots (CLIP + capture time)."""

from bisect import bisect_right
from dataclasses import dataclass
from typing import NamedTuple

import numpy as np

MAX_GROUP = 60


@dataclass(frozen=True)
class Preset:
    phash: int  # max Hamming distance for near-duplicates (≤ 7: 8-byte pigeonhole buckets)
    cos: float  # min CLIP cosine for same-scene shots
    window_s: int  # max capture-time gap for same-scene shots


PRESETS = {
    "strict": Preset(phash=4, cos=0.95, window_s=60),
    "normal": Preset(phash=6, cos=0.90, window_s=120),
    "loose": Preset(phash=7, cos=0.85, window_s=300),
}


class Item(NamedTuple):
    id: int
    taken_at: int  # ms
    phash: int  # signed int64
    emb: np.ndarray  # [512] unit vector


class _Sets:
    """Union-find that keeps member sets so cannot-link and size checks are cheap."""

    def __init__(self, ids, cannot: dict[int, set[int]]):
        self.parent = {i: i for i in ids}
        self.members = {i: {i} for i in ids}
        self.cannot = cannot

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def can_merge(self, ra, rb) -> bool:
        a, b = self.members[ra], self.members[rb]
        if len(a) + len(b) > MAX_GROUP:
            return False
        small, big = (a, b) if len(a) < len(b) else (b, a)
        return not any(self.cannot.get(x, set()) & big for x in small)

    def union(self, ra, rb):
        if len(self.members[ra]) < len(self.members[rb]):
            ra, rb = rb, ra
        self.parent[rb] = ra
        self.members[ra] |= self.members.pop(rb)


def _near_duplicate_edges(items: list[Item], max_dist: int) -> dict[tuple[int, int], float]:
    hashes = np.array([it.phash for it in items], dtype=np.int64).view(np.uint64)
    edges: dict[tuple[int, int], float] = {}
    for byte in range(8):
        keys = (hashes >> np.uint64(8 * byte)) & np.uint64(0xFF)
        order = np.argsort(keys, kind="stable")
        sorted_keys = keys[order]
        bounds = np.flatnonzero(np.diff(sorted_keys)) + 1
        for bucket in np.split(order, bounds):
            if len(bucket) < 2:
                continue
            hb = hashes[bucket]
            for k in range(len(bucket) - 1):
                d = np.bitwise_count(hb[k + 1 :] ^ hb[k])
                for j in np.flatnonzero(d <= max_dist):
                    a, b = items[bucket[k]].id, items[bucket[k + 1 + j]].id
                    key = (a, b) if a < b else (b, a)
                    edges[key] = max(edges.get(key, 0.0), 1.0 - float(d[j]) / 64.0)
    return edges


def _scene_edges(items: list[Item], cos_min: float, window_ms: int) -> dict[tuple[int, int], float]:
    by_time = sorted(items, key=lambda it: it.taken_at)
    times = [it.taken_at for it in by_time]
    embs = np.stack([it.emb for it in by_time]) if by_time else np.zeros((0, 512), np.float32)
    edges: dict[tuple[int, int], float] = {}
    for i, it in enumerate(by_time):
        j_end = bisect_right(times, it.taken_at + window_ms, lo=i + 1)
        if j_end <= i + 1:
            continue
        sims = embs[i + 1 : j_end] @ it.emb
        for k in np.flatnonzero(sims >= cos_min):
            a, b = it.id, by_time[i + 1 + k].id
            key = (a, b) if a < b else (b, a)
            edges[key] = max(edges.get(key, 0.0), float(sims[k]))
    return edges


def build_groups(
    items: list[Item],
    must: list[tuple[int, int]],
    cannot: list[tuple[int, int]],
    preset: Preset,
) -> list[list[int]]:
    """Group similar items. Returns groups (sorted ids) of ≥ 2 members; each id appears at most once."""
    ids = {it.id for it in items}
    cannot_map: dict[int, set[int]] = {}
    for a, b in cannot:
        if a in ids and b in ids:
            cannot_map.setdefault(a, set()).add(b)
            cannot_map.setdefault(b, set()).add(a)
    sets = _Sets(ids, cannot_map)

    for a, b in must:
        if a in ids and b in ids:
            ra, rb = sets.find(a), sets.find(b)
            if ra != rb:
                sets.union(ra, rb)

    edges = _near_duplicate_edges(items, preset.phash)
    for key, w in _scene_edges(items, preset.cos, preset.window_s * 1000).items():
        edges[key] = max(edges.get(key, 0.0), w)

    for (a, b), _w in sorted(edges.items(), key=lambda kv: (-kv[1], kv[0])):
        ra, rb = sets.find(a), sets.find(b)
        if ra != rb and sets.can_merge(ra, rb):
            sets.union(ra, rb)

    return sorted((sorted(m) for m in sets.members.values() if len(m) > 1), key=lambda g: g[0])
