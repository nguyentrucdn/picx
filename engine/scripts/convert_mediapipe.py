"""Dev-only: how models/face_landmarks.onnx and models/face_blendshapes.onnx were produced.

The MediaPipe Face Landmarker bundle (Apache-2.0) is a zip of TFLite models. We convert the
face-mesh and blendshape models to ONNX once so the engine only needs onnxruntime.

    pip install tensorflow tf2onnx          # in a throwaway environment
    python scripts/convert_mediapipe.py /tmp/work

Source: https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
        sha256 64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff
"""

import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"


def main() -> None:
    work = Path(sys.argv[1])
    work.mkdir(parents=True, exist_ok=True)
    task = work / "face_landmarker.task"
    urllib.request.urlretrieve(URL, task)
    zipfile.ZipFile(task).extractall(work)
    out = Path(__file__).resolve().parent.parent / "models"
    for src, dst in [("face_landmarks_detector", "face_landmarks"), ("face_blendshapes", "face_blendshapes")]:
        subprocess.check_call([sys.executable, "-m", "tf2onnx.convert", "--tflite", str(work / f"{src}.tflite"),
                               "--output", str(out / f"{dst}.onnx"), "--opset", "17"])


if __name__ == "__main__":
    main()
