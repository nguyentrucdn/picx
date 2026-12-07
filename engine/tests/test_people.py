import time

import numpy as np

from picx_engine.faces import FoundFace
from picx_engine.people import assign
from test_face_store import library, turn


def unit(v):
    return (v / np.linalg.norm(v)).astype(np.float32)


def who(seed):
    return unit(np.random.default_rng(seed).normal(size=128))


ANNA, BEN = who(1), who(2)


def like(person, seed, close=0.9):
    """A face of this person; `close` is its similarity to their average face."""
    r = who(1000 + seed)
    r = unit(r - (r @ person) * person)
    return unit(close * person + np.sqrt(1 - close**2) * r)


def f(vec, clear=True, quality=0.9):
    return FoundFace((0.1, 0.1, 0.2, 0.2), quality, clear, vec)


def photos(tmp_path, *faces_per_photo):
    s = library(tmp_path, faces=[1] * len(faces_per_photo))
    for i, fs in enumerate(faces_per_photo, 1):
        s.save_faces(i, f"hash{i}", fs)
    return s


def people(s):
    """{person id: its photos}"""
    out = {}
    for p, m in s.con.execute("SELECT pf.person_id, f.media_id FROM person_faces pf JOIN faces f ON f.id = pf.face_id ORDER BY 1, 2"):
        out.setdefault(p, []).append(m)
    return out


def groups(s):
    return sorted(people(s).values())


def test_two_people_make_two_groups_and_a_second_run_changes_nothing(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(3)], *[[f(like(BEN, 10 + i))] for i in range(3)], [f(who(50))])
    assign(s)
    assert groups(s) == [[1, 2, 3], [4, 5, 6]]  # the stranger seen once is nobody yet
    before = people(s)
    assign(s)
    assert people(s) == before


def test_new_photos_join_and_existing_people_stay_as_they_are(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(3)], *[[f(like(BEN, 10 + i))] for i in range(3)], [], [])
    assign(s)
    before = people(s)
    anna = next(p for p, m in before.items() if 1 in m)
    s.con.execute("UPDATE people SET name = 'Anna' WHERE id = ?", (anna,))
    s.save_faces(7, "hash7", [f(like(ANNA, 20)), f(like(BEN, 21))])
    s.save_faces(8, "hash8", [f(like(BEN, 22))])
    assign(s)
    after = people(s)
    assert after.keys() == before.keys()
    assert after[anna] == [1, 2, 3, 7]
    assert s.con.execute("SELECT name FROM people WHERE id = ?", (anna,)).fetchone() == ("Anna",)


def test_a_face_between_two_people_joins_neither(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(3)], *[[f(like(BEN, 10 + i))] for i in range(3)], [])
    assign(s)
    s.save_faces(7, "hash7", [f(unit(ANNA + BEN))])
    assign(s)
    assert groups(s) == [[1, 2, 3], [4, 5, 6]]


def test_two_faces_in_one_photo_are_two_people(tmp_path):
    s = photos(tmp_path, [f(like(ANNA, 1)), f(like(ANNA, 2))], [f(like(ANNA, 3))], [])  # twins, or a mirror
    assign(s)
    for m in people(s).values():
        assert len(m) == len(set(m))
    s.save_faces(3, "hash3", [f(like(ANNA, 4)), f(like(ANNA, 5))])
    assign(s)
    for m in people(s).values():
        assert len(m) == len(set(m))


def test_an_unclear_face_may_join_but_never_starts_a_person(tmp_path):
    s = photos(tmp_path, [f(like(ANNA, 1), clear=False)], [f(like(ANNA, 2), clear=False)], [], [])
    assign(s)
    assert groups(s) == []
    s.save_faces(3, "hash3", [f(like(ANNA, 3))])
    s.save_faces(4, "hash4", [f(like(ANNA, 4))])
    assign(s)
    assert groups(s) == [[1, 2, 3, 4]]


def test_a_photo_taken_out_stays_out_after_a_rescan(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(4)])
    assign(s)
    (anna,) = people(s)
    s.con.execute("INSERT INTO person_excluded VALUES (?, 4, NULL)", (anna,))
    s.con.execute("DELETE FROM person_faces WHERE face_id = (SELECT id FROM faces WHERE media_id = 4)")
    assign(s)
    assert people(s)[anna] == [1, 2, 3]
    s.save_faces(4, "hash4", [f(like(ANNA, 9))])
    assign(s)
    assert people(s)[anna] == [1, 2, 3]


def test_replaced_photos_lose_their_faces_and_empty_unnamed_people_go(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(2)], *[[f(like(BEN, i))] for i in range(2)])
    assign(s)
    anna = next(p for p, m in people(s).items() if 1 in m)
    s.con.execute("UPDATE people SET name = 'Anna' WHERE id = ?", (anna,))
    s.con.execute("UPDATE media SET content_hash = 'x' || id")
    assign(s)
    assert people(s) == {}
    assert s.con.execute("SELECT name FROM people").fetchall() == [("Anna",)]
    assert s.con.execute("SELECT count(*) FROM faces").fetchone() == (0,)


def test_off_changes_nothing(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(3)])
    turn(s, False)
    assign(s)
    assert groups(s) == []


def test_5000_faces_are_quick(tmp_path):
    n, each = 100, 50
    s = library(tmp_path, faces=[1] * (n * each))
    s.con.execute("BEGIN")
    for p in range(n):
        for k in range(each):
            m = p * each + k + 1
            s.con.execute(
                "INSERT INTO faces (media_id, content_hash, x, y, w, h, quality, clear, embedding) VALUES (?, ?, 0, 0, 1, 1, 0.9, 1, ?)",
                (m, f"hash{m}", like(who(p), m).tobytes()),
            )
    s.con.execute("COMMIT")
    t = time.time()
    assign(s)
    assert time.time() - t < 30  # about 2 s on a laptop; CI machines are slow
    assert len(people(s)) == n


def test_in_one_photo_the_better_fit_wins_not_the_sharper_face(tmp_path):
    daughter = like(ANNA, 500, close=0.6)
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(4)], *[[] for _ in range(4)])
    assign(s)
    (anna,) = people(s)
    for i in range(5, 9):
        s.save_faces(i, f"hash{i}", [f(like(daughter, 30 + i, 0.95), quality=0.95), f(like(ANNA, 40 + i, 0.85), quality=0.4)])
    assign(s)
    assert people(s)[anna] == [1, 2, 3, 4, 5, 6, 7, 8]
    hers = s.con.execute("SELECT f.quality FROM faces f JOIN person_faces pf ON pf.face_id = f.id WHERE pf.person_id = ? AND f.media_id > 4", (anna,)).fetchall()
    assert hers == [(0.4,)] * 4


def test_a_face_taken_out_of_one_person_can_join_its_real_one(tmp_path):
    ann = like(ANNA, 600, close=0.3)  # a little alike
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(3)], *[[f(like(ann, 10 + i))] for i in range(3)], [])
    assign(s)
    by = {m[0]: p for p, m in people(s).items()}
    assert len(by) == 2
    s.con.execute("INSERT INTO person_excluded VALUES (?, 7, NULL)", (by[1],))
    s.save_faces(7, "hash7", [f(unit(1.2 * ANNA + ann))])
    assign(s)
    assert 7 in people(s)[by[4]]


def test_hidden_people_and_corrections_outlive_their_faces(tmp_path):
    s = photos(tmp_path, *[[f(like(ANNA, i))] for i in range(2)], *[[f(like(BEN, i))] for i in range(2)])
    assign(s)
    a, b = sorted(people(s))
    s.con.execute("UPDATE people SET hidden = 1 WHERE id = ?", (a,))
    s.con.execute("INSERT INTO person_excluded SELECT ?, 1, NULL", (b,))
    s.con.execute("UPDATE media SET content_hash = 'x' || id")
    assign(s)
    assert [r[0] for r in s.con.execute("SELECT id FROM people ORDER BY id")] == [a, b]
