# Model notices

| File | Source | License |
|---|---|---|
| `clip_vision_q.onnx` (fetched) | OpenAI CLIP ViT-B/32 image encoder, quantized ONNX export by Xenova — https://huggingface.co/Xenova/clip-vit-base-patch32 | MIT |
| `clip_text_q.onnx`, `clip_tokenizer.json` (fetched) | OpenAI CLIP ViT-B/32 text encoder and tokenizer, quantized ONNX export by Xenova — https://huggingface.co/Xenova/clip-vit-base-patch32 | MIT |
| `yunet.onnx` (fetched) | YuNet face detector, OpenCV Zoo — https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet | MIT |
| `sface.onnx` (fetched) | SFace face recognition, OpenCV Zoo — https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface | Apache-2.0 |
| `face_landmarks.onnx` | MediaPipe Face Landmarker face-mesh model (`face_landmarks_detector.tflite`), converted to ONNX with tf2onnx — https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker | Apache-2.0 |
| `face_blendshapes.onnx` | MediaPipe Face Landmarker blendshape model (`face_blendshapes.tflite`), converted to ONNX with tf2onnx | Apache-2.0 |

`sface.onnx` is modified: its weights are stored at half precision (see `scripts/fetch_models.py`).

The MediaPipe models were converted from their TFLite form without modification of weights
(see `scripts/convert_mediapipe.py`). Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0
