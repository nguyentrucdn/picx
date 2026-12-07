"""picx local photo analysis engine."""

ENGINE_MODEL_VERSION = 1

MODEL_FILES = {
    "clip": "clip_vision_q.onnx",
    "yunet": "yunet.onnx",
    "landmarks": "face_landmarks.onnx",
    "blendshapes": "face_blendshapes.onnx",
}
