"""AI photo tools: find parts of a photo (masks), colour black-and-white photos, erase things, enlarge pictures.

Each follows the catalog's recipe for its model, like restyling (stylize.py), and writes a PNG.
"""

import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from .stylize import IMAGENET_MEAN, IMAGENET_STD, _fit, _from_output, _load, _session, _to_input

MASK_MAX_SIDE = 4096  # masks are drawn as textures: no need to be sharper than this


def _save(im: Image.Image, out: str) -> None:
    tmp = Path(f"{out}.tmp")
    im.save(tmp, format="PNG")
    os.replace(tmp, out)


def _run(sess, im: Image.Image, recipe: dict) -> np.ndarray:
    """The model's first output for this picture, as height × width × channels."""
    inp = sess.get_inputs()[0]
    y = np.asarray(sess.run([sess.get_outputs()[0].name], {inp.name: _to_input(im, recipe, inp.type)})[0], np.float32)
    while y.ndim > 3:
        y = y[0]
    if y.ndim == 2:
        return y[..., None]
    return y.transpose(1, 2, 0) if recipe["layout"] == "nchw" else y


def make_mask(photo: str, model: str, recipe: dict, parts: list[list[int]], out: str) -> dict:
    """Write where the parts are (white) as an 8-bit grey PNG, the photo's upright size (at most MASK_MAX_SIDE).

    `parts` lists, for each part, the classes that make it. For a one-channel ('alpha') model, class 1 is the channel
    and class 0 its opposite."""
    sess = _session(model)
    im = _load(photo)
    (_, _), (rw, rh) = _fit(im.width, im.height, recipe)
    y = _run(sess, im.resize((rw, rh), Image.Resampling.BILINEAR), recipe)
    classes = sorted({int(c) for p in parts for c in p})
    if recipe.get("output") == "alpha":
        a = y[..., 0]
        a = np.clip(1.0 / (1.0 + np.exp(-np.clip(a, -60, 60))) if recipe.get("sigmoid") else a, 0.0, 1.0)
        m = np.zeros_like(a)
        if 1 in classes:
            m = np.maximum(m, a)
        if 0 in classes:
            m = np.maximum(m, 1.0 - a)
    else:
        best = np.argmax(y, axis=2)
        m = np.isin(best, classes).astype(np.float32)
    small = Image.fromarray(np.clip(np.rint(m * 255), 0, 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1))
    s = min(1.0, MASK_MAX_SIDE / max(im.width, im.height))
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    _save(small.resize((w, h), Image.Resampling.BILINEAR), out)
    return {"width": w, "height": h}


# --- Lab (sRGB, D65) -----------------------------------------------------------------------------------------------
_M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
_WHITE = np.array([0.95047, 1.0, 1.08883])


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    xyz = lin @ _M.T / _WHITE
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab_to_rgb(lab: np.ndarray) -> np.ndarray:
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    xyz = np.where(f > 6 / 29, f**3, 3 * (6 / 29) ** 2 * (f - 4 / 29)) * _WHITE
    lin = np.clip(xyz @ np.linalg.inv(_M).T, 0, 1)
    c = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
    return np.clip(np.rint(c * 255), 0, 255).astype(np.uint8)


def colorize(photo: str, model: str, recipe: dict, out: str) -> dict:
    """Write the photo in colour: the model's colours (Lab a and b, at its own size) on the photo's own lightness."""
    sess = _session(model)
    im = _load(photo)
    (_, _), (rw, rh) = _fit(im.width, im.height, recipe)
    grey = im.convert("L").convert("RGB")
    ab = _run(sess, grey.resize((rw, rh), Image.Resampling.BICUBIC), recipe)[..., :2]
    big = np.stack(
        [np.asarray(Image.fromarray(ab[..., i].astype(np.float32), "F").resize(im.size, Image.Resampling.BICUBIC)) for i in (0, 1)],
        -1,
    )
    lab = rgb_to_lab(np.asarray(grey))
    lab[..., 1:] = big
    _save(Image.fromarray(lab_to_rgb(lab)), out)
    return {"width": im.width, "height": im.height}


# --- erase -----------------------------------------------------------------------------------------------------------
ERASE_MIN = 64  # px: the smallest crop around what is erased
ERASE_GROW = 4  # px: the patch covers this much beyond the brush
ERASE_SOFT = 3  # blur radius of the patch's edge


def _brushed(size: tuple[int, int], strokes: list[dict]) -> Image.Image:
    """Where the strokes went, white on black, at this size. Strokes are in 0–1 of the photo; r of its long side."""
    w, h = size
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    for k in strokes:
        r = max(1.0, float(k["r"]) * max(w, h))
        pts = [(float(x) * w, float(y) * h) for x, y in k["pts"]]
        if len(pts) > 1:
            d.line(pts, fill=255, width=max(1, round(2 * r)))
        for x, y in pts:
            d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    return m


def erase(photo: str, model: str, recipe: dict, strokes: list[dict], out: str) -> dict:
    """Fill in what the strokes cover from its surroundings. Writes the patch (RGBA: its alpha says where it goes,
    with a soft edge) and returns its place on the photo, 0–1."""
    sess = _session(model)
    im = _load(photo)
    hole = _brushed(im.size, strokes)
    bb = hole.getbbox()
    if not bb:
        raise ValueError("nothing to erase")
    # a square around it, twice its size, inside the photo
    side = min(max(2 * max(bb[2] - bb[0], bb[3] - bb[1]), ERASE_MIN), im.width, im.height)
    cx, cy = (bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2
    x0 = int(min(max(0, round(cx - side / 2)), im.width - side))
    y0 = int(min(max(0, round(cy - side / 2)), im.height - side))
    box = (x0, y0, x0 + side, y0 + side)
    size = tuple(int(v) for v in recipe["fixed"]) if recipe.get("fixed") else (512, 512)
    crop, mask = im.crop(box), hole.crop(box)
    small_mask = mask.resize(size, Image.Resampling.NEAREST)
    inputs = sess.get_inputs()
    m = (np.asarray(small_mask, np.float32) > 127).astype(np.float32)[None, None]
    if inputs[1].type == "tensor(float16)":
        m = m.astype(np.float16)
    feed = {inputs[0].name: _to_input(crop.resize(size, Image.Resampling.BICUBIC), recipe, inputs[0].type), inputs[1].name: m}
    y = sess.run([sess.get_outputs()[0].name], feed)[0]
    filled = _from_output(y, recipe).resize(crop.size, Image.Resampling.BICUBIC)
    alpha = mask.filter(ImageFilter.MaxFilter(2 * ERASE_GROW + 1)).filter(ImageFilter.GaussianBlur(ERASE_SOFT))
    filled.putalpha(alpha)
    _save(filled, out)
    return {"x": x0 / im.width, "y": y0 / im.height, "w": side / im.width, "h": side / im.height}


# --- enlarge ---------------------------------------------------------------------------------------------------------
TILE = 512
MARGIN = 16  # px of picture around each tile, so the model sees past its edges


def upscale(png: str, model: str, recipe: dict, scale: int, out: str, tile: int = TILE) -> dict:
    """Write the picture enlarged `scale` times (2 or 4) by the model, a tile at a time. Transparency is enlarged
    plainly."""
    sess = _session(model)
    with Image.open(png) as src:
        src.load()
        alpha = src.getchannel("A") if src.mode in ("RGBA", "LA") else None
        im = src.convert("RGB")
    k = int(recipe.get("scale") or 4)
    w, h = im.size
    big = np.zeros((h * k, w * k, 3), np.uint8)
    for ty in range(0, h, tile):
        for tx in range(0, w, tile):
            l, t = max(0, tx - MARGIN), max(0, ty - MARGIN)
            r, b = min(w, tx + tile + MARGIN), min(h, ty + tile + MARGIN)
            part = _from_output(
                sess.run([sess.get_outputs()[0].name], {sess.get_inputs()[0].name: _to_input(im.crop((l, t, r, b)), recipe, sess.get_inputs()[0].type)})[0],
                recipe,
            )
            a = np.asarray(part)
            cw, ch = min(tile, w - tx), min(tile, h - ty)
            ox, oy = (tx - l) * k, (ty - t) * k
            big[ty * k : (ty + ch) * k, tx * k : (tx + cw) * k] = a[oy : oy + ch * k, ox : ox + cw * k]
    result = Image.fromarray(big)
    tw, th = w * scale, h * scale
    if (tw, th) != result.size:
        result = result.resize((tw, th), Image.Resampling.LANCZOS)
    if alpha is not None:
        result.putalpha(alpha.resize((tw, th), Image.Resampling.LANCZOS))
    _save(result, out)
    return {"width": tw, "height": th}


# --- tap to select -----------------------------------------------------------------------------------------------------
def select(photo: str, model: str, recipe: dict, points: list[dict], out: str) -> dict:
    """Find the thing under the clicked points (EfficientSAM-style: picture, point coordinates and labels in; three
    candidate masks and their predicted quality out). Writes the candidates, smallest first, as `<out>-0.png`,
    `-1.png`, `-2.png` (8-bit grey, the photo's upright size, at most MASK_MAX_SIDE) and returns which is best."""
    if not points:
        raise ValueError("no points")
    sess = _session(model)
    im = _load(photo)
    fw, fh = (int(v) for v in recipe["fixed"]) if recipe.get("fixed") else (1024, 1024)
    inputs = sess.get_inputs()
    n = inputs[1].shape[2] if isinstance(inputs[1].shape[2], int) else len(points)
    if len(points) > n:
        raise ValueError(f"at most {n} points")
    coords = np.zeros((1, 1, n, 2), np.float32)
    labels = np.full((1, 1, n), -1, np.float32)
    for i, p in enumerate(points):
        coords[0, 0, i] = [float(p["x"]) * fw, float(p["y"]) * fh]
        labels[0, 0, i] = 1 if p.get("on", True) else 0
    feed = {
        inputs[0].name: _to_input(im.resize((fw, fh), Image.Resampling.BILINEAR), recipe, inputs[0].type),
        inputs[1].name: coords,
        inputs[2].name: labels.astype(np.int64) if inputs[2].type == "tensor(int64)" else labels,
    }
    masks, iou = sess.run(None, feed)[:2]
    masks = np.asarray(masks, np.float32).reshape(-1, masks.shape[-2], masks.shape[-1])[:3]
    iou = np.asarray(iou, np.float32).reshape(-1)[:3]
    order = sorted(range(len(masks)), key=lambda i: int((masks[i] > 0).sum()))
    s = min(1.0, MASK_MAX_SIDE / max(im.width, im.height))
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    for k, i in enumerate(order):
        # scores (0 is the edge), stretched back to the photo's shape; the edge is soft where they are near 0
        big = np.asarray(Image.fromarray(masks[i], "F").resize((w, h), Image.Resampling.BILINEAR))
        a = np.clip(big + 0.5, 0.0, 1.0)
        _save(Image.fromarray(np.rint(a * 255).astype(np.uint8), "L"), f"{out}-{k}.png")
    return {"best": order.index(int(np.argmax(iou))), "width": w, "height": h}


# --- depth -------------------------------------------------------------------------------------------------------------
DEPTH_MAX_SIDE = 1024


def _box(a: np.ndarray, r: int) -> np.ndarray:
    """The mean over a (2r+1)² square around each pixel (edges: the part inside)."""
    c = np.pad(a, ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    h, w = a.shape
    y0 = np.clip(np.arange(h) - r, 0, h)
    y1 = np.clip(np.arange(h) + r + 1, 0, h)
    x0 = np.clip(np.arange(w) - r, 0, w)
    x1 = np.clip(np.arange(w) + r + 1, 0, w)
    s = c[y1][:, x1] - c[y0][:, x1] - c[y1][:, x0] + c[y0][:, x0]
    return s / ((y1 - y0)[:, None] * (x1 - x0)[None, :])


def guided(guide: np.ndarray, src: np.ndarray, r: int, eps: float) -> np.ndarray:
    """He et al.'s guided filter: `src` smoothed, its edges moved onto the guide's (both 2-D, 0–1)."""
    mg, ms = _box(guide, r), _box(src, r)
    var = _box(guide * guide, r) - mg * mg
    cov = _box(guide * src, r) - mg * ms
    a = cov / (var + eps)
    b = ms - a * mg
    return _box(a, r) * guide + _box(b, r)


def depth(photo: str, model: str, recipe: dict, out: str) -> dict:
    """Write how near each place in the photo is (white near, black far) as an 8-bit grey PNG, at most
    DEPTH_MAX_SIDE. The model gives relative nearness; it is spread between its 1st and 99th percentiles, then
    enlarged with the photo as a guide so its edges follow the photo's. Nearness is shown as its square root."""
    sess = _session(model)
    im = _load(photo)
    (_, _), (rw, rh) = _fit(im.width, im.height, recipe)
    y = _run(sess, im.resize((rw, rh), Image.Resampling.BICUBIC), recipe)[..., 0]
    lo, hi = np.percentile(y, 1), np.percentile(y, 99)
    # nearness falls off like 1 / distance, crowding everything far away near black: the square root spreads it out
    near = np.sqrt(np.clip((y - lo) / max(hi - lo, 1e-6), 0.0, 1.0)).astype(np.float32)
    s = min(1.0, DEPTH_MAX_SIDE / max(im.width, im.height))
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    big = np.asarray(Image.fromarray(near, "F").resize((w, h), Image.Resampling.BILINEAR), np.float32)
    grey = np.asarray(im.convert("L").resize((w, h), Image.Resampling.BILINEAR), np.float32) / 255.0
    r = max(2, round(max(w, h) / 128))
    sharp = np.clip(guided(grey, big, r, 1e-3), 0.0, 1.0)
    _save(Image.fromarray(np.rint(sharp * 255).astype(np.uint8), "L"), out)
    return {"width": w, "height": h}


# --- fix shake ---------------------------------------------------------------------------------------------------------
DEBLUR_TILE = 512
DEBLUR_MARGIN = 32
DEBLUR_OUT_MAX = 4096
# NAFNet averages over a fixed 384 px window inside (its training size × 1.5): smaller pictures make it fail
DEBLUR_MIN = 448


def deblur(photo: str, model: str, recipe: dict, out: str, tile: int = DEBLUR_TILE) -> dict:
    """Write the photo with camera shake fixed. The model runs, a tile at a time, on a copy at most `maxSide`; what it
    changed there (sharp − small) is enlarged and added to the photo, so the photo keeps its own fine detail."""
    sess = _session(model)
    im = _load(photo)
    s = min(1.0, DEBLUR_OUT_MAX / max(im.width, im.height))
    if s < 1:
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.Resampling.LANCZOS)
    (sw, sh), (_, _) = _fit(im.width, im.height, {**recipe, "multiple": 1, "fixed": None})
    small = im.resize((sw, sh), Image.Resampling.LANCZOS) if (sw, sh) != im.size else im
    m = int(recipe.get("multiple") or 1)
    src = np.asarray(small)
    fixed = np.zeros((sh, sw, 3), np.float32)
    inp = sess.get_inputs()[0]
    for ty in range(0, sh, tile):
        for tx in range(0, sw, tile):
            l, t = max(0, tx - DEBLUR_MARGIN), max(0, ty - DEBLUR_MARGIN)
            r, b = min(sw, tx + tile + DEBLUR_MARGIN), min(sh, ty + tile + DEBLUR_MARGIN)
            # at least DEBLUR_MIN each way: more of the photo around the tile, or (a small photo) mirrored
            if r - l < DEBLUR_MIN:
                l = max(0, r - DEBLUR_MIN)
                r = min(sw, l + DEBLUR_MIN)
            if b - t < DEBLUR_MIN:
                t = max(0, b - DEBLUR_MIN)
                b = min(sh, t + DEBLUR_MIN)
            part = src[t:b, l:r]
            # and sides a multiple of m
            ph = max(DEBLUR_MIN - part.shape[0], 0) + (-max(DEBLUR_MIN, part.shape[0])) % m
            pw = max(DEBLUR_MIN - part.shape[1], 0) + (-max(DEBLUR_MIN, part.shape[1])) % m
            if ph or pw:
                part = np.pad(part, ((0, ph), (0, pw), (0, 0)), mode="symmetric")
            y = np.asarray(sess.run(None, {inp.name: _to_input(Image.fromarray(part), recipe, inp.type)})[0], np.float32)
            got = np.asarray(_from_output(y, recipe), np.float32)
            cw, ch = min(tile, sw - tx), min(tile, sh - ty)
            fixed[ty : ty + ch, tx : tx + cw] = got[ty - t : ty - t + ch, tx - l : tx - l + cw]
    if (sw, sh) == im.size:
        result = fixed
    else:
        diff = fixed - src.astype(np.float32)
        up = np.stack(
            [np.asarray(Image.fromarray(diff[..., c], "F").resize(im.size, Image.Resampling.BICUBIC)) for c in range(3)], -1
        )
        result = np.asarray(im, np.float32) + up
    _save(Image.fromarray(np.clip(np.rint(result), 0, 255).astype(np.uint8)), out)
    return {"width": im.width, "height": im.height}


# --- reading text --------------------------------------------------------------------------------------------------------
# PaddleOCR's way: a detector marks where text is (a probability per pixel), each line is cut out and a recogniser reads
# it (CTC: a character or "nothing" per column). Lines are taken as upright boxes: tilted text reads less well.
TEXT_DET_THRESH = 0.3  # a pixel is text above this
TEXT_BOX_THRESH = 0.6  # a box is kept when its pixels average this
TEXT_UNCLIP = 1.5  # boxes are grown by area × this / perimeter (the detector marks only the middle of the letters)
TEXT_MIN_SCORE = 0.5  # a line is kept when the recogniser is this sure of it on average
TEXT_REC_HEIGHT = 48
TEXT_REC_MAX_WIDTH = 1600
_IMAGENET = (np.array(IMAGENET_MEAN, np.float32), np.array(IMAGENET_STD, np.float32))


def _components(bitmap: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Boxes (x0, y0, x1, y1, exclusive) around the 8-connected parts of a 2-D bool array, from its runs of True."""
    parent: list[int] = []

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    runs: list[tuple[int, int, int]] = []  # row, start, end (exclusive)
    prev: list[int] = []  # run indices on the row above
    for y in range(bitmap.shape[0]):
        row = bitmap[y]
        if not row.any():
            prev = []
            continue
        edges = np.flatnonzero(np.diff(np.concatenate(([0], row.view(np.int8), [0]))))
        cur = []
        for s, e in zip(edges[::2], edges[1::2]):
            i = len(runs)
            runs.append((y, int(s), int(e)))
            parent.append(i)
            for j in prev:
                _, ps, pe = runs[j]
                if ps <= e and pe >= s:  # touching, diagonals included
                    a, b = find(i), find(j)
                    if a != b:
                        parent[a] = b
            cur.append(i)
        prev = cur
    boxes: dict[int, list[int]] = {}
    for i, (y, s, e) in enumerate(runs):
        r = find(i)
        b = boxes.get(r)
        if b is None:
            boxes[r] = [s, y, e, y + 1]
        else:
            b[0], b[1], b[2], b[3] = min(b[0], s), min(b[1], y), max(b[2], e), max(b[3], y + 1)
    return [tuple(b) for b in boxes.values()]  # type: ignore[misc]


def _ctc(probs: np.ndarray, charset: str) -> tuple[str, float]:
    """The text a recogniser's output (columns × classes; class 0 is "nothing", class k the charset's k-th) reads, and
    how sure it is (the mean of the chosen characters' probabilities)."""
    best = probs.argmax(axis=1)
    sure = probs.max(axis=1)
    chars, scores = [], []
    last = 0
    for k, p in zip(best, sure):
        if k != last and k != 0 and k <= len(charset):
            chars.append(charset[k - 1])
            scores.append(float(p))
        last = k
    return "".join(chars), (sum(scores) / len(scores) if scores else 0.0)


def read_text(photo: str, det_model: str, rec_model: str, recipe: dict) -> dict:
    """The text in a photo: its lines (text, how sure, box in 0–1 of the photo), top to bottom, and all of it as one
    string."""
    det, rec = _session(det_model), _session(rec_model)
    im = _load(photo)
    w, h = im.size
    s = min(1.0, int(recipe.get("maxSide") or 960) / max(w, h))
    m = int(recipe.get("multiple") or 32)
    dw, dh = max(m, round(w * s / m) * m), max(m, round(h * s / m) * m)
    a = np.asarray(im.resize((dw, dh), Image.Resampling.BILINEAR), np.float32)[..., ::-1] / 255.0  # BGR, as Paddle reads
    a = (a - _IMAGENET[0]) / _IMAGENET[1]
    prob = np.asarray(det.run(None, {det.get_inputs()[0].name: a.transpose(2, 0, 1)[None].astype(np.float32)})[0], np.float32)
    prob = prob.reshape(prob.shape[-2], prob.shape[-1])
    charset = str(recipe["charset"]) + " "
    lines = []
    for x0, y0, x1, y1 in _components(prob > TEXT_DET_THRESH):
        bw, bh = x1 - x0, y1 - y0
        if min(bw, bh) < 3 or prob[y0:y1, x0:x1].mean() < TEXT_BOX_THRESH * 0.5:
            continue
        if float(prob[y0:y1, x0:x1][prob[y0:y1, x0:x1] > TEXT_DET_THRESH].mean()) < TEXT_BOX_THRESH:
            continue
        grow = bw * bh * TEXT_UNCLIP / (2 * (bw + bh))
        # back to the photo's pixels, grown
        fx, fy = w / dw, h / dh
        l, t = max(0.0, (x0 - grow) * fx), max(0.0, (y0 - grow) * fy)
        r, b = min(float(w), (x1 + grow) * fx), min(float(h), (y1 + grow) * fy)
        if b - t > 1.5 * (r - l):  # standing up: not read
            continue
        crop = im.crop((round(l), round(t), round(r), round(b)))
        cw = min(TEXT_REC_MAX_WIDTH, max(TEXT_REC_HEIGHT // 4, round(crop.width * TEXT_REC_HEIGHT / max(1, crop.height))))
        c = np.asarray(crop.resize((cw, TEXT_REC_HEIGHT), Image.Resampling.BILINEAR), np.float32)[..., ::-1]
        c = (c / 255.0 - 0.5) / 0.5
        out = np.asarray(rec.run(None, {rec.get_inputs()[0].name: c.transpose(2, 0, 1)[None].astype(np.float32)})[0], np.float32)
        text, score = _ctc(out.reshape(out.shape[-2], out.shape[-1]), charset)
        text = " ".join(text.split())
        if score >= TEXT_MIN_SCORE and any(ch.isalnum() for ch in text):  # not a stray mark read as a plus
            lines.append({"text": text, "score": round(score, 3), "box": [l / w, t / h, (r - l) / w, (b - t) / h]})
    lines.sort(key=lambda x: (round(x["box"][1] * 20), x["box"][0]))
    return {"text": "\n".join(x["text"] for x in lines), "lines": lines}


# --- faces: restore, find their parts ---------------------------------------------------------------------------------
# Where the eyes, nose and mouth corners of a face go in a 512 × 512 crop (FFHQ's alignment, which GFPGAN and
# CelebAMask-HQ face parsing both expect: the face in the middle, with hair, ears and chin around it).
FFHQ_512 = np.array(
    [[192.98138, 239.94708], [318.90277, 240.1936], [256.63416, 314.01935], [201.26117, 371.41043], [313.08905, 371.15118]]
)
FACE_CROP = 512
FACE_MIN_PX = 12  # faces narrower than this (pixels) are left alone
RESTORE_OUT_MAX = 4096


def _to_crop(points: np.ndarray) -> np.ndarray:
    """The 3 × 3 rotation + scale + shift taking a face's five points (photo pixels) to FFHQ_512."""
    x, y = points[:, 0].astype(np.float64), points[:, 1].astype(np.float64)
    one, zero = np.ones(len(x)), np.zeros(len(x))
    m = np.concatenate([np.stack([x, -y, one, zero], 1), np.stack([y, x, zero, one], 1)])
    a, b, c, d = np.linalg.lstsq(m, np.concatenate([FFHQ_512[:, 0], FFHQ_512[:, 1]]), rcond=None)[0]
    return np.array([[a, -b, c], [b, a, d], [0, 0, 1]])


def _warp(im: Image.Image, to_out: np.ndarray, size: tuple[int, int]) -> Image.Image:
    """`im` drawn through `to_out` (3 × 3, from its pixels to the result's) into a picture of `size`."""
    # PIL wants, for each result pixel, where to read: the inverse, between pixel centres
    shift = np.array([[1, 0, 0.5], [0, 1, 0.5], [0, 0, 1]])
    k = np.linalg.inv(shift) @ np.linalg.inv(to_out) @ shift
    return im.transform(size, Image.Transform.AFFINE, tuple(k[:2].ravel()), Image.Resampling.BILINEAR)


def _faces(im: Image.Image, detect) -> list[np.ndarray]:
    """Each face's five points (photo pixels), biggest first; faces too small to work on are left out."""
    return [d[4:14].reshape(5, 2) for d in detect(np.asarray(im)) if d[2] >= FACE_MIN_PX]


def _paste_back(canvas: np.ndarray, crop: np.ndarray, to_crop: np.ndarray, combine) -> None:
    """Put a picture made in a face's crop (H × W or H × W × C, FACE_CROP square) back where the face is on `canvas`,
    combining with what is there by `combine(old, new)`, only over the part of the photo the crop covers."""
    h, w = canvas.shape[:2]
    corners = np.linalg.inv(to_crop) @ np.array([[0, FACE_CROP, 0, FACE_CROP], [0, 0, FACE_CROP, FACE_CROP], [1, 1, 1, 1]])
    x0, y0 = max(0, int(np.floor(corners[0].min()))), max(0, int(np.floor(corners[1].min())))
    x1, y1 = min(w, int(np.ceil(corners[0].max()))), min(h, int(np.ceil(corners[1].max())))
    if x1 <= x0 or y1 <= y0:
        return
    # from the region's pixels to the crop's
    region_to_crop = to_crop @ np.array([[1, 0, x0], [0, 1, y0], [0, 0, 1]])
    chans = [crop] if crop.ndim == 2 else [crop[..., i] for i in range(crop.shape[2])]
    back = [np.asarray(_warp(Image.fromarray(c.astype(np.float32), "F"), np.linalg.inv(region_to_crop), (x1 - x0, y1 - y0))) for c in chans]
    new = back[0] if crop.ndim == 2 else np.stack(back, -1)
    canvas[y0:y1, x0:x1] = combine(canvas[y0:y1, x0:x1], new)


def _crop_mask() -> np.ndarray:
    """Where a restored face replaces the photo, in its crop: all but a soft border."""
    m = Image.new("L", (FACE_CROP, FACE_CROP), 0)
    ImageDraw.Draw(m).rectangle((40, 40, FACE_CROP - 40, FACE_CROP - 40), fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(20)), np.float32) / 255.0


def _crop_fade() -> np.ndarray:
    """1 inside a face's crop, fading to 0 over its outer 24 pixels."""
    m = Image.new("L", (FACE_CROP, FACE_CROP), 0)
    ImageDraw.Draw(m).rectangle((16, 16, FACE_CROP - 16, FACE_CROP - 16), fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(8)), np.float32) / 255.0


def restore_faces(photo: str, model: str, recipe: dict, out: str, detect) -> dict:
    """Write the photo's faces restored (GFPGAN: an aligned 512 × 512 face in and out, −1..1) as an RGBA PNG the
    photo's size (at most RESTORE_OUT_MAX): the restored faces, with a soft edge, and transparent everywhere else."""
    sess = _session(model)
    im = _load(photo)
    s = min(1.0, RESTORE_OUT_MAX / max(im.width, im.height))
    if s < 1:
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.Resampling.LANCZOS)
    canvas = np.zeros((im.height, im.width, 4), np.float32)
    inp = sess.get_inputs()[0]
    found = _faces(im, detect)
    edge = _crop_mask()
    for pts in found:
        to_crop = _to_crop(pts)
        crop = _warp(im, to_crop, (FACE_CROP, FACE_CROP))
        y = np.asarray(sess.run(None, {inp.name: _to_input(crop, recipe, inp.type)})[0], np.float32)
        face = np.asarray(_from_output(y, recipe), np.float32)
        rgba = np.concatenate([face, edge[..., None] * 255.0], -1)

        def over(old: np.ndarray, new: np.ndarray) -> np.ndarray:
            a = new[..., 3:] / 255.0
            out_a = a + old[..., 3:] / 255.0 * (1 - a)
            rgb = (new[..., :3] * a + old[..., :3] * (old[..., 3:] / 255.0) * (1 - a)) / np.maximum(out_a, 1e-6)
            return np.concatenate([rgb, out_a * 255.0], -1)

        _paste_back(canvas, rgba, to_crop, over)
    _save(Image.fromarray(np.clip(np.rint(canvas), 0, 255).astype(np.uint8), "RGBA"), out)
    return {"faces": len(found), "width": im.width, "height": im.height}


def face_parts_mask(photo: str, model: str, recipe: dict, parts: list[list[int]], out: str, detect) -> dict:
    """Like make_mask, for a model trained on aligned faces (CelebAMask-HQ parsing): each face is cut out and aligned,
    its parts found, and put back; elsewhere the mask is black."""
    sess = _session(model)
    im = _load(photo)
    s = min(1.0, MASK_MAX_SIDE / max(im.width, im.height))
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    canvas = np.zeros((h, w), np.float32)
    classes = sorted({int(c) for p in parts for c in p})
    inp = sess.get_inputs()[0]
    found = _faces(im, detect)
    for pts in found:
        to_crop = _to_crop(pts)
        crop = _warp(im, to_crop, (FACE_CROP, FACE_CROP))
        y = _run(sess, crop, recipe)  # h × w × classes, at the model's own (smaller) size
        best = np.argmax(y, axis=2)
        small = Image.fromarray((np.isin(best, classes) * 255).astype(np.uint8), "L")
        m = np.asarray(small.resize((FACE_CROP, FACE_CROP), Image.Resampling.BILINEAR).filter(ImageFilter.GaussianBlur(2)), np.float32) / 255.0
        m *= _crop_fade()  # long hair or a neck going past the crop: fades out rather than stopping in a line
        _paste_back(canvas, m, _to_crop(pts * s), np.maximum)
    _save(Image.fromarray(np.clip(np.rint(canvas * 255), 0, 255).astype(np.uint8), "L"), out)
    return {"faces": len(found), "width": w, "height": h}
