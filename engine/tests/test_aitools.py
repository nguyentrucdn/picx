"""AI tools in the engine: masks, colourise (and, below, erase and enlarge), with tiny generated models."""

import numpy as np
import onnx
from onnx import TensorProto, helper
from PIL import Image

from picx_engine.aitools import colorize, erase, lab_to_rgb, make_mask, rgb_to_lab, upscale


def _save(path, nodes, inits=(), inputs=None):
    inputs = inputs or [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, "H", "W"])]
    outs = [helper.make_tensor_value_info("y", TensorProto.FLOAT, None)]
    m = helper.make_model(helper.make_graph(nodes, "t", inputs, outs, initializer=list(inits)), opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return str(path)


def _const(name, v):
    return helper.make_tensor(name, TensorProto.FLOAT, [], [float(v)])


def classes_model(path):
    """Two classes: 1 where the picture is bright, 0 where it is dark."""
    nodes = [
        helper.make_node("ReduceMean", ["x"], ["b"], axes=[1], keepdims=1),
        helper.make_node("Sub", ["one", "b"], ["d"]),
        helper.make_node("Concat", ["d", "b"], ["y"], axis=1),
    ]
    return _save(path, nodes, [_const("one", 1)])


def alpha_model(path):
    """One channel: how bright the picture is, 0–1."""
    return _save(path, [helper.make_node("ReduceMean", ["x"], ["y"], axes=[1], keepdims=1)])


def ab_model(path, a=40.0, b=0.0):
    """Lab a and b everywhere, whatever the picture."""
    nodes = [
        helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1),
        helper.make_node("Mul", ["m", "zero"], ["z"]),
        helper.make_node("Add", ["z", "a"], ["ya"]),
        helper.make_node("Add", ["z", "b"], ["yb"]),
        helper.make_node("Concat", ["ya", "yb"], ["y"], axis=1),
    ]
    return _save(path, nodes, [_const("zero", 0), _const("a", a), _const("b", b)])


def recipe(**kw):
    r = {"layout": "nchw", "range": "0..1", "channels": "rgb", "multiple": 8, "fixed": None, "maxSide": 256}
    r.update(kw)
    return r


def halves(path, w=120, h=80):
    """Left half white, right half black."""
    a = np.zeros((h, w, 3), np.uint8)
    a[:, : w // 2] = 255
    Image.fromarray(a).save(path)
    return str(path)


def test_mask_from_classes_the_left_half_class_becomes_white(tmp_path):
    out = tmp_path / "m.png"
    r = make_mask(halves(tmp_path / "p.png"), classes_model(tmp_path / "c.onnx"), recipe(output="classes"), [[1]], str(out))
    m = np.asarray(Image.open(out))
    assert m.ndim == 2 and r == {"width": 120, "height": 80} and m.shape == (80, 120)
    assert m[:, :50].min() > 240 and m[:, 70:].max() < 15
    # several parts: either class makes the mask
    make_mask(halves(tmp_path / "p.png"), classes_model(tmp_path / "c.onnx"), recipe(output="classes"), [[0], [1]], str(out))
    assert np.asarray(Image.open(out)).min() > 240


def test_mask_from_alpha_and_inverted_for_background(tmp_path):
    photo, model = halves(tmp_path / "p.png"), alpha_model(tmp_path / "a.onnx")
    make_mask(photo, model, recipe(output="alpha"), [[1]], str(tmp_path / "s.png"))
    make_mask(photo, model, recipe(output="alpha"), [[0]], str(tmp_path / "b.png"))
    s, b = (np.asarray(Image.open(tmp_path / n)).astype(int) for n in ("s.png", "b.png"))
    assert s[:, :50].min() > 240 and s[:, 70:].max() < 15
    assert np.abs(s + b - 255).max() <= 1


def logits_model(path):
    """One channel of raw scores: +1.5 where the picture is white, −1.5 where black."""
    nodes = [
        helper.make_node("ReduceMean", ["x"], ["b"], axes=[1], keepdims=1),
        helper.make_node("Sub", ["b", "half"], ["c"]),
        helper.make_node("Mul", ["c", "k"], ["y"]),
    ]
    return _save(path, nodes, [_const("half", 0.5), _const("k", 3)])


def test_mask_from_raw_scores_with_sigmoid(tmp_path):
    out = tmp_path / "m.png"
    make_mask(halves(tmp_path / "p.png"), logits_model(tmp_path / "l.onnx"), recipe(output="alpha", sigmoid=True), [[1]], str(out))
    m = np.asarray(Image.open(out)).astype(int)
    # logistic(±1.5) is 0.82 / 0.18 (209 / 46); clipping the scores would give 255 / 0
    assert abs(m[:, :50].mean() - 209) < 8 and abs(m[:, 70:].mean() - 46) < 8


def test_mask_is_the_photo_upright_size_exif_6(tmp_path):
    a = np.zeros((80, 120, 3), np.uint8)
    a[:40] = 255  # top half white as stored; shown turned, it is the right half
    exif = Image.Exif()
    exif[0x0112] = 6
    Image.fromarray(a).save(tmp_path / "t.jpg", exif=exif, quality=95)
    out = tmp_path / "m.png"
    make_mask(str(tmp_path / "t.jpg"), classes_model(tmp_path / "c.onnx"), recipe(output="classes"), [[1]], str(out))
    m = np.asarray(Image.open(out))
    assert m.shape == (120, 80)
    assert m[:, 50:].min() > 240 and m[:, :30].max() < 15


def test_lab_round_trip():
    rgb = np.random.default_rng(2).integers(0, 256, (16, 16, 3)).astype(np.uint8)
    assert np.abs(lab_to_rgb(rgb_to_lab(rgb)).astype(int) - rgb).max() <= 1


def test_colorize_keeps_the_photo_lightness_and_adds_the_model_colour(tmp_path):
    g = np.tile(np.linspace(40, 220, 100, dtype=np.uint8)[None, :, None], (60, 1, 3))
    Image.fromarray(g).save(tmp_path / "g.png")
    out = tmp_path / "c.png"
    r = colorize(str(tmp_path / "g.png"), ab_model(tmp_path / "ab.onnx"), recipe(output="ab"), str(out))
    c = np.asarray(Image.open(out).convert("RGB"))
    assert r == {"width": 100, "height": 60} and c.shape == (60, 100, 3)
    # lightness kept (away from the ends, where the added colour falls outside sRGB and is clipped)
    assert np.abs(rgb_to_lab(c)[:, 20:80, 0] - rgb_to_lab(g)[:, 20:80, 0]).max() < 2.5
    mid = c[:, 40:60].reshape(-1, 3).mean(0)
    assert mid[0] > mid[1] + 25  # reddish


def test_mask_and_colorize_are_engine_requests(tmp_path):
    from test_server import Engine
    from test_store import make_db

    from conftest import MODELS

    db = make_db(tmp_path, n=0)
    e = Engine(str(db), str(tmp_path / "cache"), str(MODELS))
    try:
        photo = halves(tmp_path / "p.png")
        r = e.call("mask", photo=photo, model=classes_model(tmp_path / "c.onnx"), recipe=recipe(output="classes"), parts=[[1]], out=str(tmp_path / "m.png"))
        assert r["result"] == {"width": 120, "height": 80}
        r = e.call("colorize", photo=photo, model=ab_model(tmp_path / "ab.onnx"), recipe=recipe(output="ab"), out=str(tmp_path / "c.png"))
        assert r["result"] == {"width": 120, "height": 80}
        assert "error" in e.call("mask", photo=photo, model=str(tmp_path / "none.onnx"), recipe=recipe(output="classes"), parts=[[1]], out=str(tmp_path / "x.png"))
        stroke = {"pts": [[0.5, 0.5]], "r": 0.05, "amount": 1}
        r = e.call("erase", photo=photo, model=inpaint_model(tmp_path / "l.onnx"), recipe=recipe(fixed=[64, 64]), strokes=[stroke], out=str(tmp_path / "e.png"))
        assert set(r["result"]) == {"x", "y", "w", "h"}
        r = e.call("upscale", png=photo, model=nearest_model(tmp_path / "n.onnx"), recipe=recipe(scale=4), scale=2, out=str(tmp_path / "u.png"))
        assert r["result"] == {"width": 240, "height": 160}
    finally:
        e.close()


def inpaint_model(path, size=64):
    """LaMa's inputs (image, mask); fills the masked part with the picture's mean colour."""
    inputs = [
        helper.make_tensor_value_info("image", TensorProto.FLOAT, [1, 3, size, size]),
        helper.make_tensor_value_info("mask", TensorProto.FLOAT, [1, 1, size, size]),
    ]
    nodes = [
        helper.make_node("ReduceMean", ["image"], ["mean"], axes=[2, 3], keepdims=1),
        helper.make_node("Sub", ["one", "mask"], ["keep"]),
        helper.make_node("Mul", ["image", "keep"], ["a"]),
        helper.make_node("Mul", ["mean", "mask"], ["b"]),
        helper.make_node("Add", ["a", "b"], ["y"]),
    ]
    return _save(path, nodes, [_const("one", 1)], inputs)


def dot_photo(path, w=200, h=100, at=(100, 50)):
    a = np.full((h, w, 3), 120, np.uint8)
    yy, xx = np.mgrid[:h, :w]
    a[(xx - at[0]) ** 2 + (yy - at[1]) ** 2 <= 36] = (250, 20, 20)
    Image.fromarray(a).save(path)
    return str(path)


def test_erase_fills_the_stroke_and_returns_its_placement(tmp_path):
    photo = dot_photo(tmp_path / "p.png")
    out = tmp_path / "e.png"
    stroke = {"pts": [[0.5, 0.5]], "r": 0.05, "amount": 1}
    box = erase(photo, inpaint_model(tmp_path / "l.onnx"), recipe(fixed=[64, 64]), [stroke], str(out))
    x, y, w, h = (box[k] for k in "xywh")
    assert 0 < x < 0.5 < x + w < 1 and 0 < y < 0.5 < y + h <= 1
    patch = np.asarray(Image.open(out))
    assert patch.shape[2] == 4 and patch.shape[1] == round(w * 200) and patch.shape[0] == round(h * 100)
    cy, cx = patch.shape[0] // 2, patch.shape[1] // 2
    assert patch[cy, cx, 3] == 255  # covers the dot
    assert patch[0, 0, 3] < 10  # and fades out away from it
    assert abs(int(patch[cy, cx, 0]) - 120) < 40 and abs(int(patch[cy, cx, 1]) - 120) < 40  # filled like its surroundings


def test_erase_near_an_edge_clips_the_crop(tmp_path):
    photo = dot_photo(tmp_path / "p.png", at=(4, 50))
    stroke = {"pts": [[0.02, 0.5]], "r": 0.04, "amount": 1}
    box = erase(photo, inpaint_model(tmp_path / "l.onnx"), recipe(fixed=[64, 64]), [stroke], str(tmp_path / "e.png"))
    assert box["x"] == 0 and box["w"] <= 1 and box["y"] >= 0 and box["y"] + box["h"] <= 1


def nearest_model(path, pool=False):
    """Enlarges 4× (nearest neighbour), after a 3 × 3 blur when `pool` (so tiles need their margins)."""
    nodes, src = [], "x"
    if pool:
        nodes.append(helper.make_node("AveragePool", ["x"], ["p"], kernel_shape=[3, 3], pads=[1, 1, 1, 1], count_include_pad=0))
        src = "p"
    nodes.append(helper.make_node("Resize", [src, "", "scales"], ["y"], mode="nearest"))
    scales = helper.make_tensor("scales", TensorProto.FLOAT, [4], [1, 1, 4, 4])
    return _save(path, nodes, [scales])


def gradient(path, w=150, h=110, alpha=False):
    xx, yy = np.meshgrid(np.linspace(0, 255, w), np.linspace(0, 255, h))
    a = np.stack([xx, yy, (xx + yy) / 2] + ([np.where(xx > 128, 255, 0)] if alpha else []), -1).astype(np.uint8)
    Image.fromarray(a, "RGBA" if alpha else "RGB").save(path)
    return str(path), a


def test_upscale_4x_and_2x_with_a_nearest_neighbour_model(tmp_path):
    png, a = gradient(tmp_path / "g.png")
    model = nearest_model(tmp_path / "n.onnx")
    assert upscale(png, model, recipe(scale=4), 4, str(tmp_path / "4.png")) == {"width": 600, "height": 440}
    big = np.asarray(Image.open(tmp_path / "4.png").convert("RGB")).astype(int)
    assert np.abs(big[::4, ::4] - a).max() <= 1
    assert upscale(png, model, recipe(scale=4), 2, str(tmp_path / "2.png")) == {"width": 300, "height": 220}


def test_tiles_leave_no_seam(tmp_path):
    png, _ = gradient(tmp_path / "g.png")
    model = nearest_model(tmp_path / "p.onnx", pool=True)
    upscale(png, model, recipe(scale=4), 4, str(tmp_path / "t.png"), tile=32)
    upscale(png, model, recipe(scale=4), 4, str(tmp_path / "w.png"), tile=4096)
    t, w = (np.asarray(Image.open(tmp_path / n).convert("RGB")).astype(int) for n in ("t.png", "w.png"))
    assert np.abs(t - w).max() <= 1


def test_upscale_keeps_alpha(tmp_path):
    png, a = gradient(tmp_path / "g.png", alpha=True)
    upscale(png, nearest_model(tmp_path / "n.onnx"), recipe(scale=4), 4, str(tmp_path / "o.png"))
    o = np.asarray(Image.open(tmp_path / "o.png"))
    assert o.shape == (440, 600, 4)
    assert o[:, :100, 3].max() < 10 and o[:, -100:, 3].min() > 245


# --- tap to select, depth, fix shake ---------------------------------------------------------------------------------
from picx_engine.aitools import deblur, depth, select  # noqa: E402


def select_model(path, side=64):
    """EfficientSAM's shape: three candidates (bright half, everything, nothing) and their scores (0.9, 0.1, 0.5)."""
    ins = [
        helper.make_tensor_value_info("img", TensorProto.FLOAT, [1, 3, side, side]),
        helper.make_tensor_value_info("pts", TensorProto.FLOAT, [1, 1, 6, 2]),
        helper.make_tensor_value_info("lab", TensorProto.FLOAT, [1, 1, 6]),
    ]
    outs = [helper.make_tensor_value_info("masks", TensorProto.FLOAT, None), helper.make_tensor_value_info("iou", TensorProto.FLOAT, None)]
    nodes = [
        helper.make_node("ReduceMean", ["img"], ["b"], axes=[1], keepdims=1),
        helper.make_node("Sub", ["b", "half"], ["c"]),
        helper.make_node("Mul", ["c", "ten"], ["c0"]),
        helper.make_node("Mul", ["b", "zero"], ["z"]),
        helper.make_node("Add", ["z", "one"], ["c1"]),
        helper.make_node("Sub", ["z", "one"], ["c2"]),
        helper.make_node("Concat", ["c0", "c1", "c2"], ["m"], axis=1),
        helper.make_node("Unsqueeze", ["m", "ax0"], ["masks"]),
        helper.make_node("ReduceSum", ["pts"], ["sp"], keepdims=0),
        helper.make_node("ReduceSum", ["lab"], ["sl"], keepdims=0),
        helper.make_node("Add", ["sp", "sl"], ["s"]),
        helper.make_node("Mul", ["s", "zero"], ["s0"]),
        helper.make_node("Add", ["scores", "s0"], ["iou"]),
    ]
    inits = [_const("half", 0.5), _const("ten", 10), _const("zero", 0), _const("one", 1),
             helper.make_tensor("ax0", TensorProto.INT64, [1], [0]),
             helper.make_tensor("scores", TensorProto.FLOAT, [1, 1, 3], [0.9, 0.1, 0.5])]
    m = helper.make_model(helper.make_graph(nodes, "s", ins, outs, initializer=inits), opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return str(path)


def test_select_writes_three_candidates_smallest_first_and_names_the_best(tmp_path):
    out = tmp_path / "sel"
    r = select(halves(tmp_path / "p.png"), select_model(tmp_path / "s.onnx"), recipe(fixed=[64, 64]), [{"x": 0.2, "y": 0.5, "on": True}, {"x": 0.8, "y": 0.5, "on": False}], str(out))
    assert r["best"] == 1 and (r["width"], r["height"]) == (120, 80)
    a, b, c = (np.asarray(Image.open(f"{out}-{k}.png")) for k in range(3))
    assert a.shape == (80, 120) and a.max() < 10  # nothing
    assert b[:, :50].min() > 240 and b[:, 70:].max() < 15  # the bright half
    assert c.min() > 150  # everything


def test_select_refuses_too_many_points(tmp_path):
    import pytest

    with pytest.raises(ValueError):
        select(halves(tmp_path / "p.png"), select_model(tmp_path / "s.onnx"), recipe(fixed=[64, 64]), [{"x": 0.5, "y": 0.5}] * 7, str(tmp_path / "x"))


def nearness_model(path):
    """Relative nearness as Depth Anything gives it (batch × height × width): how bright the picture is."""
    return _save(path, [helper.make_node("ReduceMean", ["x"], ["y"], axes=[1], keepdims=0)])


def test_depth_is_white_where_near_and_follows_the_photo(tmp_path):
    out = tmp_path / "d.png"
    r = depth(halves(tmp_path / "p.png", 300, 200), nearness_model(tmp_path / "d.onnx"), recipe(multiple=14, maxSide=98), str(out))
    d = np.asarray(Image.open(out))
    assert r == {"width": 300, "height": 200} and d.shape == (200, 300)
    assert d[:, :140].min() > 235 and d[:, 160:].max() < 20  # sharp at the photo's own edge despite the small model size


def shift_model(path):
    """Changes every picture the same way (half as bright, plus a quarter), after a 3 × 3 blur so tiles need margins."""
    nodes = [
        helper.make_node("AveragePool", ["x"], ["p"], kernel_shape=[3, 3], pads=[1, 1, 1, 1], count_include_pad=0),
        helper.make_node("Mul", ["p", "half"], ["h"]),
        helper.make_node("Add", ["h", "quarter"], ["y"]),
    ]
    return _save(path, nodes, [_const("half", 0.5), _const("quarter", 0.25)])


def test_deblur_full_size_in_tiles_without_seams(tmp_path):
    png, a = gradient(tmp_path / "g.png")
    model = shift_model(tmp_path / "s.onnx")
    r = deblur(png, model, recipe(multiple=8, maxSide=4096), str(tmp_path / "t.png"), tile=32)
    deblur(png, model, recipe(multiple=8, maxSide=4096), str(tmp_path / "w.png"), tile=4096)
    t, w = (np.asarray(Image.open(tmp_path / n)).astype(int) for n in ("t.png", "w.png"))
    assert r == {"width": 150, "height": 110}
    assert np.abs(t - w).max() <= 1
    assert np.abs(w[5:-5, 5:-5] - (a[5:-5, 5:-5] * 0.5 + 64)).max() <= 3


def test_deblur_on_a_smaller_copy_adds_what_changed_to_the_photo(tmp_path):
    png, a = gradient(tmp_path / "g.png")
    deblur(png, shift_model(tmp_path / "s.onnx"), recipe(multiple=8, maxSide=60), str(tmp_path / "o.png"))
    o = np.asarray(Image.open(tmp_path / "o.png")).astype(int)
    assert o.shape == a.shape
    assert np.abs(o[8:-8, 8:-8] - (a[8:-8, 8:-8] * 0.5 + 64)).max() <= 8


# --- reading text ------------------------------------------------------------------------------------------------------
from picx_engine.aitools import _components, _ctc, read_text  # noqa: E402


def detector_model(path):
    """Text is where the picture is bright: a probability per pixel, as PaddleOCR's detector gives it."""
    nodes = [
        helper.make_node("ReduceMean", ["x"], ["m"], axes=[1], keepdims=1),
        helper.make_node("Mul", ["m", "k"], ["s"]),
        helper.make_node("Sigmoid", ["s"], ["y"]),
    ]
    return _save(path, nodes, [_const("k", 4)])


def reader_model(path):
    """Reads "hi" whatever the picture: four columns of classes (nothing, h, i, space): h h - i."""
    rows = [[0, 1, 0, 0], [0, 1, 0, 0], [1, 0, 0, 0], [0, 0, 1, 0]]
    nodes = [
        helper.make_node("ReduceSum", ["x"], ["s"], keepdims=0),
        helper.make_node("Mul", ["s", "zero"], ["z"]),
        helper.make_node("Add", ["cols", "z"], ["y"]),
    ]
    cols = helper.make_tensor("cols", TensorProto.FLOAT, [1, 4, 4], [float(v) for r in rows for v in r])
    return _save(path, nodes, [_const("zero", 0), cols])


def test_components_find_separate_parts_with_their_boxes():
    a = np.zeros((10, 20), bool)
    a[1:3, 2:8] = True
    a[3, 8] = True  # touches the first diagonally
    a[6:9, 12:18] = True
    assert sorted(_components(a)) == [(2, 1, 9, 4), (12, 6, 18, 9)]
    assert _components(np.zeros((4, 4), bool)) == []


def test_ctc_merges_repeats_and_drops_nothing():
    p = np.eye(4)[[1, 1, 0, 1, 2, 2, 3, 0]]
    assert _ctc(p, "ab ") == ("aab ", 1.0)


def test_read_text_finds_lines_and_reads_them(tmp_path):
    a = np.zeros((200, 300, 3), np.uint8)
    a[30:60, 40:200] = 255  # a line of text, as the fake detector sees it
    a[120:150, 60:260] = 255
    Image.fromarray(a).save(tmp_path / "p.png")
    r = read_text(str(tmp_path / "p.png"), detector_model(tmp_path / "d.onnx"), reader_model(tmp_path / "r.onnx"), {"maxSide": 320, "multiple": 32, "charset": "hi"})
    assert r["text"] == "hi\nhi"
    assert len(r["lines"]) == 2
    x, y, w, h = r["lines"][0]["box"]
    assert x < 40 / 300 and y < 30 / 200 and x + w > 200 / 300 and y + h > 60 / 200  # grown around the letters
    # nothing bright: nothing read
    Image.fromarray(np.zeros((100, 100, 3), np.uint8)).save(tmp_path / "e.png")
    assert read_text(str(tmp_path / "e.png"), detector_model(tmp_path / "d.onnx"), reader_model(tmp_path / "r.onnx"), {"charset": "hi"}) == {"text": "", "lines": []}


# --- faces: restore, parts -------------------------------------------------------------------------------------------
from picx_engine.aitools import FFHQ_512, face_parts_mask, restore_faces  # noqa: E402


def one_face(img):
    """A fake detector: one face in the middle of the picture, its five points where FFHQ puts them, at half size."""
    h, w = img.shape[:2]
    s = min(w, h) / 1024
    pts = (FFHQ_512 - 256) * s + [w / 2, h / 2]
    return np.array([[w / 4, h / 4, w / 2, h / 2, *pts.ravel(), 0.99]])


def grey_model(path):
    """Gives back a mid-grey face (0 in −1..1) whatever it is given."""
    return _save(path, [helper.make_node("Mul", ["x", "zero"], ["y"])], [_const("zero", 0)])


def lips_model(path):
    """Face parsing's shape (19 classes at a quarter of the size): class 11 (upper lip) everywhere."""
    nodes = [
        helper.make_node("AveragePool", ["x"], ["p"], kernel_shape=[4, 4], strides=[4, 4]),
        helper.make_node("ReduceMean", ["p"], ["m"], axes=[1], keepdims=1),
        helper.make_node("Mul", ["m", "zero"], ["z"]),
        helper.make_node("Add", ["z", "classes"], ["y"]),
    ]
    classes = helper.make_tensor("classes", TensorProto.FLOAT, [1, 19, 1, 1], [1.0 if i == 11 else 0.0 for i in range(19)])
    return _save(path, nodes, [_const("zero", 0), classes])


def test_restore_faces_paints_only_the_face_with_a_soft_edge(tmp_path):
    a = np.zeros((300, 400, 3), np.uint8)
    a[..., 0] = 200
    Image.fromarray(a).save(tmp_path / "p.png")
    r = restore_faces(str(tmp_path / "p.png"), grey_model(tmp_path / "g.onnx"), recipe(range="-1..1", fixed=[512, 512]), str(tmp_path / "o.png"), one_face)
    o = np.asarray(Image.open(tmp_path / "o.png"))
    assert r["faces"] == 1 and o.shape == (300, 400, 4)
    assert o[150, 200, 3] == 255 and abs(int(o[150, 200, 0]) - 128) <= 2  # the face: the model's grey
    assert o[5, 5, 3] == 0  # far from it: untouched
    assert ((o[150, :, 3] > 0) & (o[150, :, 3] < 255)).sum() >= 4  # its edge fades
    # no face: nothing painted
    r = restore_faces(str(tmp_path / "p.png"), grey_model(tmp_path / "g.onnx"), recipe(range="-1..1", fixed=[512, 512]), str(tmp_path / "n.png"), lambda img: np.zeros((0, 15)))
    assert r["faces"] == 0 and np.asarray(Image.open(tmp_path / "n.png"))[..., 3].max() == 0


def test_face_parts_mask_is_found_per_face_and_put_back(tmp_path):
    Image.fromarray(np.full((300, 400, 3), 120, np.uint8)).save(tmp_path / "p.png")
    rec = recipe(norm="imagenet", fixed=[512, 512], output="classes", faces=True)
    r = face_parts_mask(str(tmp_path / "p.png"), lips_model(tmp_path / "l.onnx"), rec, [[11, 12]], str(tmp_path / "m.png"), one_face)
    m = np.asarray(Image.open(tmp_path / "m.png"))
    assert r["faces"] == 1 and m.shape == (300, 400)
    assert m[150, 200] > 240 and m[3, 3] < 10  # the face's crop is "lips"; outside it, nothing
    face_parts_mask(str(tmp_path / "p.png"), lips_model(tmp_path / "l.onnx"), rec, [[13]], str(tmp_path / "h.png"), one_face)
    assert np.asarray(Image.open(tmp_path / "h.png")).max() < 10  # a part that isn't there
