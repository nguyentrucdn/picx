"""Best-pick scoring within a group, with a short human-readable reason."""

from typing import NamedTuple


class Signals(NamedTuple):
    id: int
    sharpness: float
    exposure: float
    aesthetic: float
    faces: int
    eyes_open: float | None
    face_sharpness: float | None


class Ranked(NamedTuple):
    id: int
    rank: int
    best: bool
    score: float
    reason: str | None


def _norm(values: list[float]) -> list[float]:
    """Relative to the group's best (log-scale inputs), so small differences stay small."""
    hi = max(values)
    return [1.0 if hi <= 1e-9 else max(0.0, v) / hi for v in values]


def rank_group(members: list[Signals]) -> list[Ranked]:
    sharp = _norm([m.sharpness for m in members])
    with_faces = any(m.faces > 0 for m in members)
    fs_raw = [m.face_sharpness if m.face_sharpness is not None else m.sharpness for m in members]
    face_sharp = _norm(fs_raw)
    eyes = [m.eyes_open if m.eyes_open is not None else 0.5 for m in members]

    scores = []
    for i, m in enumerate(members):
        if with_faces:
            s = 0.40 * eyes[i] + 0.25 * face_sharp[i] + 0.15 * sharp[i] + 0.10 * m.exposure + 0.10 * m.aesthetic
        else:
            s = 0.50 * sharp[i] + 0.25 * m.exposure + 0.25 * m.aesthetic
        scores.append(s)

    order = sorted(range(len(members)), key=lambda i: (-scores[i], members[i].id))
    b = order[0]
    reason = _reason(members, b, with_faces, sharp, face_sharp)
    out = []
    for rank, i in enumerate(order, start=1):
        out.append(Ranked(members[i].id, rank, i == b, round(scores[i], 4), reason if i == b else None))
    return out


def _reason(members: list[Signals], b: int, with_faces: bool, sharp: list[float], face_sharp: list[float]) -> str:
    m = members[b]
    others = [x for i, x in enumerate(members) if i != b]
    parts: list[str] = []
    if with_faces and m.faces > 0 and m.eyes_open is not None and m.eyes_open >= 0.6:
        if m.faces > 1:
            parts.append("all eyes open")
        elif any(o.eyes_open is not None and o.eyes_open < 0.5 for o in others):
            parts.append("eyes open")
    top_sharp = face_sharp if with_faces else sharp
    if top_sharp[b] >= max(top_sharp) - 1e-9 and len(set(round(v, 6) for v in top_sharp)) > 1:
        parts.append("sharpest")
    if others and m.exposure >= max(o.exposure for o in others) + 0.05:
        parts.append("best exposure")
    if others and m.aesthetic > max(o.aesthetic for o in others):
        parts.append("most appealing")
    return "; ".join(parts[:2]) if parts else "best overall"
