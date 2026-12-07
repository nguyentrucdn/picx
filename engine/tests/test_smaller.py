"""Scripts that make the shipped engine and models smaller."""

import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from build_engine import drop_unused_runtime  # noqa: E402
from fetch_models import halve  # noqa: E402


def test_halving_a_model_keeps_its_answers(tmp_path):
    w = np.random.default_rng(0).normal(size=(64, 32)).astype(np.float32)
    info = helper.make_tensor_value_info
    g = helper.make_graph(
        [helper.make_node("MatMul", ["x", "w"], ["y"])], "g",
        # like SFace's export, the weights are also listed as inputs
        [info("x", TensorProto.FLOAT, [1, 64]), info("w", TensorProto.FLOAT, [64, 32])],
        [info("y", TensorProto.FLOAT, [1, 32])], [numpy_helper.from_array(w, "w")],
    )
    full, half = tmp_path / "full.onnx", tmp_path / "half.onnx"
    onnx.save(helper.make_model(g, opset_imports=[helper.make_opsetid("", 11)], ir_version=6), full)
    halve(full, half)
    assert half.stat().st_size < full.stat().st_size * 0.6
    x = np.random.default_rng(1).normal(size=(1, 64)).astype(np.float32)
    s = ort.InferenceSession(str(half), providers=["CPUExecutionProvider"])
    assert [i.name for i in s.get_inputs()] == ["x"]
    np.testing.assert_allclose(s.run(None, {"x": x})[0], x @ w, atol=0.01)


def test_the_spare_runtime_is_dropped_only_when_nothing_links_to_it(tmp_path):
    for names in (["libonnxruntime.1.32.0.dylib"], ["libonnxruntime.so.1.32.0"], ["onnxruntime.dll"]):
        for linked in (False, True):
            d = tmp_path / f"{names[0]}-{linked}" / "onnxruntime" / "capi"
            d.mkdir(parents=True)
            (d / names[0]).write_bytes(b"x")
            (d / "libonnxruntime_providers_shared.so").write_bytes(b"x")
            (d / "onnxruntime_pybind11_state.so").write_bytes(b"\0" + (names[0].encode() if linked else b"") + b"\0")
            drop_unused_runtime(d.parent.parent)
            assert (d / names[0]).exists() == linked
            assert (d / "onnxruntime_pybind11_state.so").exists() and (d / "libonnxruntime_providers_shared.so").exists()
