from picx_engine.scoring import Signals, rank_group


def S(id, sharp=5.0, exp=0.8, aes=0.5, faces=0, eyes=None, fsharp=None):
    return Signals(id, sharp, exp, aes, faces, eyes, fsharp)


def best(ranked):
    return next(r for r in ranked if r.best)


def test_sharpest_wins_without_faces():
    r = rank_group([S(1, sharp=4.0), S(2, sharp=6.0), S(3, sharp=5.0)])
    b = best(r)
    assert b.id == 2 and "sharpest" in b.reason
    assert [x.rank for x in sorted(r, key=lambda x: x.rank)] == [1, 2, 3]
    assert sum(x.best for x in r) == 1


def test_open_eyes_beat_a_sharper_blink():
    r = rank_group([S(1, sharp=7.0, faces=1, eyes=0.2, fsharp=7.0), S(2, sharp=6.0, faces=1, eyes=0.85, fsharp=6.0)])
    b = best(r)
    assert b.id == 2
    assert b.reason.startswith("eyes open")


def test_group_photo_reason_says_all_eyes_open():
    r = rank_group([S(1, faces=3, eyes=0.8, fsharp=6, sharp=6), S(2, faces=3, eyes=0.3, fsharp=5, sharp=5)])
    assert best(r).reason.startswith("all eyes open")


def test_unknown_eyes_count_as_neutral_and_ties_break_on_id():
    r = rank_group([S(5), S(3)])
    assert best(r).id == 3
    assert best(r).reason


def test_reason_has_at_most_two_parts():
    r = rank_group([S(1, sharp=9, exp=0.95, aes=0.9), S(2, sharp=4, exp=0.5, aes=0.1)])
    assert len(best(r).reason.split("; ")) <= 2
