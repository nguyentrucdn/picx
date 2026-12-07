import ast
from pathlib import Path

import numpy as np

from picx_engine.models import decode_yunet, nms

SRC = Path(__file__).resolve().parent.parent / "src" / "picx_engine"


def test_shipped_engine_does_not_import_opencv():
    """OpenCV wheels bundle FFmpeg (H.264/HEVC decoders); the public build must not ship it."""
    offenders = []
    for f in SRC.rglob("*.py"):
        for node in ast.walk(ast.parse(f.read_text())):
            names = [a.name for a in node.names] if isinstance(node, (ast.Import, ast.ImportFrom)) else []
            mod = node.module if isinstance(node, ast.ImportFrom) else None
            if any(n.split(".")[0] == "cv2" for n in names) or (mod or "").split(".")[0] == "cv2":
                offenders.append(f.name)
    assert offenders == []


def _empty_outputs():
    out = {}
    for s, n in ((8, 6400), (16, 1600), (32, 400)):
        out[f"cls_{s}"] = np.zeros((1, n, 1), np.float32)
        out[f"obj_{s}"] = np.zeros((1, n, 1), np.float32)
        out[f"bbox_{s}"] = np.zeros((1, n, 4), np.float32)
        out[f"kps_{s}"] = np.zeros((1, n, 10), np.float32)
    return out


def test_decode_yunet_maps_an_anchor_to_a_box_and_landmarks():
    out = _empty_outputs()
    # stride 16 grid is 40x40; anchor at row 5, col 10 -> index 5*40+10
    i = 5 * 40 + 10
    out["cls_16"][0, i, 0] = 0.9
    out["obj_16"][0, i, 0] = 0.9
    out["bbox_16"][0, i] = [0.5, 0.5, np.log(4.0), np.log(5.0)]  # centre (10.5, 5.5)*16, size 64x80
    out["kps_16"][0, i] = [0, 0, 1, 0, 0.5, 0.5, 0, 1, 1, 1]
    dets = decode_yunet(out, score_min=0.5)
    assert dets.shape == (1, 15)
    x, y, w, h = dets[0, :4]
    assert np.allclose([x, y, w, h], [168 - 32, 88 - 40, 64, 80])
    assert np.allclose(dets[0, 4:6], [160, 80])  # first landmark: (col + 0) * 16, (row + 0) * 16
    assert abs(dets[0, 14] - 0.9) < 1e-5


def test_nms_keeps_the_best_of_overlapping_boxes():
    boxes = np.array([[0, 0, 100, 100], [5, 5, 100, 100], [300, 300, 50, 50]], np.float32)
    scores = np.array([0.8, 0.9, 0.7], np.float32)
    assert sorted(nms(boxes, scores, 0.3)) == [1, 2]
