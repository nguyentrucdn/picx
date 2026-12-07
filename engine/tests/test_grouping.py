import time

import numpy as np

from picx_engine.grouping import PRESETS, Item, build_groups

MIN = 60_000
rng = np.random.default_rng(7)


def unit(v):
    return (v / np.linalg.norm(v)).astype(np.float32)


def rand_emb():
    return unit(rng.normal(size=512))


def near(e, cos):
    """An embedding with the given cosine similarity to unit vector e."""
    r = rng.normal(size=512)
    r -= (r @ e) * e
    r = unit(r)
    return unit(cos * e + np.sqrt(1 - cos**2) * r)


def rand_hash():
    return int(rng.integers(-(2**63), 2**63 - 1, dtype=np.int64))


def flip(h, bits):
    v = h & 0xFFFFFFFFFFFFFFFF
    for b in bits:
        v ^= 1 << b
    return v - (1 << 64) if v >= 1 << 63 else v


N = PRESETS["normal"]


def ids(groups):
    return sorted(sorted(g) for g in groups)


def test_near_duplicates_group_regardless_of_time():
    h = rand_hash()
    items = [Item(1, 0, h, rand_emb()), Item(2, 3 * 86_400_000, flip(h, [3, 40]), rand_emb()), Item(3, 0, rand_hash(), rand_emb())]
    assert ids(build_groups(items, [], [], N)) == [[1, 2]]


def test_same_scene_needs_the_time_window():
    e = rand_emb()
    within = [Item(1, 0, rand_hash(), e), Item(2, 30_000, rand_hash(), near(e, 0.96))]
    assert ids(build_groups(within, [], [], N)) == [[1, 2]]
    apart = [Item(1, 0, rand_hash(), e), Item(2, 10 * MIN, rand_hash(), near(e, 0.96))]
    assert build_groups(apart, [], [], N) == []


def test_strictness_changes_the_cosine_threshold():
    e = rand_emb()
    items = [Item(1, 0, rand_hash(), e), Item(2, 10_000, rand_hash(), near(e, 0.92))]
    assert ids(build_groups(items, [], [], PRESETS["normal"])) == [[1, 2]]
    assert build_groups(items, [], [], PRESETS["strict"]) == []
    assert ids(build_groups(items, [], [], PRESETS["loose"])) == [[1, 2]]


def test_cannot_link_keeps_items_apart():
    e = rand_emb()
    a, b, c = Item(1, 0, rand_hash(), e), Item(2, 1000, rand_hash(), near(e, 0.97)), Item(3, 2000, rand_hash(), near(e, 0.99))
    groups = ids(build_groups([a, b, c], [], [(1, 2)], N))
    assert all(not ({1, 2} <= set(g)) for g in groups)
    assert any(3 in g for g in groups)


def test_must_link_groups_dissimilar_items():
    items = [Item(1, 0, rand_hash(), rand_emb()), Item(2, 99 * MIN, rand_hash(), rand_emb())]
    assert ids(build_groups(items, [(1, 2)], [], N)) == [[1, 2]]
    assert build_groups(items, [(1, 99)], [], N) == []  # unknown ids are ignored


def test_chains_are_capped():
    e = rand_emb()
    items = []
    for i in range(100):
        e = near(e, 0.97)
        items.append(Item(i, i * 1000, rand_hash(), e))
    groups = build_groups(items, [], [], N)
    assert groups and max(len(g) for g in groups) <= 60
    assert len({x for g in groups for x in g}) == sum(len(g) for g in groups)


def test_twenty_thousand_items_are_fast_and_find_planted_bursts():
    items, planted = [], []
    t = 0
    for i in range(20_000):
        t += int(rng.integers(5 * MIN, 30 * MIN))
        items.append(Item(i, t, rand_hash(), rand_emb()))
    next_id = 20_000
    for k in range(500):
        base = items[k * 37]
        twin = Item(next_id, base.taken_at + 2000, rand_hash(), near(base.emb, 0.97))
        items.append(twin)
        planted.append((base.id, twin.id))
        next_id += 1
    start = time.perf_counter()
    groups = build_groups(items, [], [], N)
    elapsed = time.perf_counter() - start
    where = {x: gi for gi, g in enumerate(groups) for x in g}
    found = sum(1 for a, b in planted if a in where and where.get(a) == where.get(b))
    assert elapsed < 10, elapsed
    assert found / len(planted) >= 0.95
