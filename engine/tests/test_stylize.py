import numpy as np
import onnx
import pytest
from onnx import TensorProto, helper
from PIL import Image

from picx_engine.stylize import stylize


def _model(path, layout="nhwc", op="Identity", style=False, gray=False, fixed=None):
    h, w = (fixed[1], fixed[0]) if fixed else ("H", "W")
    shape = [1, h, w, 3] if layout == "nhwc" else [1, 3, h, w]
    ch = 3 if layout == "nhwc" else 1
    inputs = [helper.make_tensor_value_info("x", TensorProto.FLOAT, shape)]
    nodes = [helper.make_node(op, ["x"], ["y0"])]
    last = "y0"
    if style:
        inputs.append(helper.make_tensor_value_info("s", TensorProto.FLOAT, [1, 3, "S", "S"] if layout == "nchw" else [1, "S", "S", 3]))
        nodes += [
            helper.make_node("ReduceMean", ["s"], ["m"], keepdims=1),
            helper.make_node("Mul", ["m", "zero"], ["m0"]),
            helper.make_node("Add", [last, "m0"], ["y1"]),
        ]
        last = "y1"
    if gray:
        nodes.append(helper.make_node("ReduceMean", [last], ["g"], axes=[ch], keepdims=1))
        last = "g"
    nodes.append(helper.make_node("Identity", [last], ["y"]))
    out_shape = None
    graph = helper.make_graph(
        nodes, "t", inputs, [helper.make_tensor_value_info("y", TensorProto.FLOAT, out_shape)],
        initializer=[helper.make_tensor("zero", TensorProto.FLOAT, [], [0.0])],
    )
    m = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return str(path)


def _recipe(**kw):
    r = {"layout": "nhwc", "range": "0..1", "channels": "rgb", "multiple": 1, "fixed": None, "maxSide": 4096}
    r.update(kw)
    return r


def _photo(path, w=64, h=32):
    rng = np.random.default_rng(1)
    a = rng.integers(0, 256, (h, w, 3), dtype=np.uint8)
    Image.fromarray(a).save(path)
    return str(path), a


@pytest.mark.parametrize("layout", ["nhwc", "nchw"])
@pytest.mark.parametrize("rng", ["0..1", "-1..1", "0..255"])
@pytest.mark.parametrize("channels", ["rgb", "bgr"])
def test_identity_model_returns_the_photo(tmp_path, layout, rng, channels):
    photo, a = _photo(tmp_path / "p.png")
    model = _model(tmp_path / "m.onnx", layout)
    out = tmp_path / "o.png"
    r = stylize(photo, model, _recipe(layout=layout, range=rng, channels=channels), str(out))
    assert r == {"width": 64, "height": 32}
    b = np.asarray(Image.open(out).convert("RGB")).astype(int)
    assert np.abs(b - a.astype(int)).max() <= 2


def test_output_range_can_differ(tmp_path):
    photo, a = _photo(tmp_path / "p.png")
    model = _model(tmp_path / "m.onnx", op="Neg")
    out = tmp_path / "o.png"
    # in 0..1, negated is -1..0; read back as -1..1 it is (1 - x) / 2 of the way up
    stylize(photo, model, _recipe(outRange="-1..1"), str(out))
    b = np.asarray(Image.open(out).convert("RGB")).astype(float)
    assert np.abs(b - (1 - a / 255.0) * 127.5).max() <= 2


@pytest.mark.parametrize("size", [(1001, 37), (37, 1001), (333, 250)])
def test_odd_sizes_keep_aspect(tmp_path, size):
    photo, _ = _photo(tmp_path / "p.png", *size)
    model = _model(tmp_path / "m.onnx")
    out = tmp_path / "o.png"
    r = stylize(photo, model, _recipe(multiple=32, maxSide=512), str(out))
    w, h = Image.open(out).size
    assert (w, h) == (r["width"], r["height"])
    assert max(w, h) <= 512
    assert abs(w / h - size[0] / size[1]) / (size[0] / size[1]) < 0.03


def test_fixed_size_models_are_resized_back(tmp_path):
    photo, _ = _photo(tmp_path / "p.png", 300, 200)
    model = _model(tmp_path / "m.onnx", "nchw", fixed=(128, 128))
    out = tmp_path / "o.png"
    r = stylize(photo, model, _recipe(layout="nchw", fixed=[128, 128]), str(out))
    assert Image.open(out).size == (300, 200) == (r["width"], r["height"])


def test_one_channel_output_becomes_grey(tmp_path):
    photo, a = _photo(tmp_path / "p.png")
    model = _model(tmp_path / "m.onnx", "nchw", gray=True)
    out = tmp_path / "o.png"
    stylize(photo, model, _recipe(layout="nchw"), str(out))
    b = np.asarray(Image.open(out).convert("RGB")).astype(int)
    assert np.abs(b[..., 0] - a.mean(axis=2)).max() <= 2
    assert (b[..., 0] == b[..., 2]).all()


def test_two_input_recipe_gets_the_style_image(tmp_path):
    photo, a = _photo(tmp_path / "p.png")
    style, _ = _photo(tmp_path / "s.png", 50, 80)
    model = _model(tmp_path / "m.onnx", "nchw", style=True)
    out = tmp_path / "o.png"
    stylize(photo, model, _recipe(layout="nchw", styleImage={"size": 64}), str(out), str(style))
    assert np.abs(np.asarray(Image.open(out).convert("RGB")).astype(int) - a).max() <= 2
    with pytest.raises(ValueError):
        stylize(photo, model, _recipe(layout="nchw", styleImage={"size": 64}), str(out))


def test_exif_orientation_is_applied(tmp_path):
    a = np.zeros((20, 40, 3), np.uint8)
    im = Image.fromarray(a)
    exif = im.getexif()
    exif[0x0112] = 6  # rotate 90°
    im.save(tmp_path / "p.jpg", exif=exif)
    model = _model(tmp_path / "m.onnx")
    r = stylize(str(tmp_path / "p.jpg"), model, _recipe(), str(tmp_path / "o.png"))
    assert r == {"width": 20, "height": 40}


def test_bad_model_file_raises_a_clear_error(tmp_path):
    photo, _ = _photo(tmp_path / "p.png")
    bad = tmp_path / "bad.onnx"
    bad.write_bytes(b"not a model at all")
    with pytest.raises(ValueError, match="model"):
        stylize(photo, str(bad), _recipe(), str(tmp_path / "o.png"))
    assert not (tmp_path / "o.png").exists()


def _plain_model(path, shape, nodes, extra_out=False, inits=()):
    inputs = [helper.make_tensor_value_info("x", TensorProto.FLOAT, shape)]
    outs = [helper.make_tensor_value_info("y", TensorProto.FLOAT, None)]
    if extra_out:
        nodes = nodes + [helper.make_node("Identity", ["y"], ["y2"])]
        outs.append(helper.make_tensor_value_info("y2", TensorProto.FLOAT, None))
    m = helper.make_model(helper.make_graph(nodes, "t", inputs, outs, initializer=list(inits)), opset_imports=[helper.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return str(path)


def test_a_model_without_a_batch_dimension(tmp_path):
    photo, a = _photo(tmp_path / "p.png")
    model = _plain_model(tmp_path / "m.onnx", ["H", "W", 3], [helper.make_node("Identity", ["x"], ["y"])])
    out = tmp_path / "o.png"
    stylize(photo, model, _recipe(range="0..255", channels="bgr", batch=False), str(out))
    assert np.abs(np.asarray(Image.open(out).convert("RGB")).astype(int) - a).max() <= 2


def test_imagenet_normalisation_and_inverted_output(tmp_path):
    photo, a = _photo(tmp_path / "p.png")
    mean = helper.make_tensor("mean", TensorProto.FLOAT, [1, 3, 1, 1], [0.485, 0.456, 0.406])
    std = helper.make_tensor("std", TensorProto.FLOAT, [1, 3, 1, 1], [0.229, 0.224, 0.225])
    # undo the normalisation in the model, so the output is the photo in 0..1; the recipe then inverts it
    nodes = [helper.make_node("Mul", ["x", "std"], ["s"]), helper.make_node("Add", ["s", "mean"], ["y"])]
    model = _plain_model(tmp_path / "m.onnx", [1, 3, "H", "W"], nodes, extra_out=True, inits=[mean, std])
    out = tmp_path / "o.png"
    stylize(photo, model, _recipe(layout="nchw", norm="imagenet", invert=True), str(out))
    assert np.abs(np.asarray(Image.open(out).convert("RGB")).astype(int) - (255 - a.astype(int))).max() <= 2
