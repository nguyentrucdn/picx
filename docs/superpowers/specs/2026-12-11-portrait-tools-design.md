# Portrait tools: restore faces, face parts, smoothing

## Why

After the general editing tools (project 4) and search, the user asked for the portrait tools proposed earlier:
restoring faces in old or blurry photos, and editing parts of a face. The user approved the plan below and said to
build it.

## What the user sees

- **Restore faces** (Adjust › Detail, 0–100): each face is found, aligned, restored and blended back with a soft
  edge; the rest of the photo is untouched. The restored faces are made once per photo, then mixed in by the slider.
- **Face parts** (Areas › More parts…, under "Face parts"): lips, teeth and mouth, eyes, eyebrows, face skin, nose,
  ears, hair around faces, neck and glasses. Every face in the photo is analysed on its own. The parts then work like
  any AI area: sliders, Recolour, brush, invert.
- **Smoothing** (every area, 0–100): softens fine detail (skin) toward a slight blur and keeps edges (eyes, lips).
- **Settings › AI models:** "Restore faces" appears under Tools and "Face parts" under Finding parts.

## Models (downloaded from their publishers; nothing uploaded)

| use | Model | Licence | Size |
|---|---|---|---|
| `restore` | GFPGAN 1.4, FaceFusion's ONNX copy (facefusion/models-3.0.0) | Apache-2.0 | 340 MB |
| `mask` with `faces: true` | jonathandinu/face-parsing (SegFormer B5, CelebAMask-HQ), Xenova's fp16 ONNX | Non-commercial research and education | 172 MB |

The face-parsing licence is as restrictive as the NVIDIA SegFormer models already in the catalog. The model list
shows it, as it does for those.

## Decisions (mine)

- **Finding faces:** with picx's bundled YuNet detector, the same one used for People and face accessories. Faces
  narrower than 12 px are skipped.
- **Alignment:** five points to FFHQ's 512 × 512 template, used by both models.
- **Restoring:** the restored face is pasted back through the inverse transform with a 40 px soft border. The result
  is stored as an RGBA picture (`cache/restored`) and drawn over the photo in the retouch step, after Fix shake.
- **Face parts:** each face's class map is upsampled and faded over the crop's outer 24 px, so long hair doesn't end
  in a line. Faces are combined by taking the maximum. A new recipe flag, `faces: true`, sends a mask model this way.
- **Smoothing:** it reuses the area blur pass with σ = 0.4 % of the long side. It mixes toward the blurred picture
  where the difference is small: smoothstep from 0.04 to 0.16.

## Not done

Swapping faces, changing expressions or age, and anything else generative (rejected earlier). Faces turned far to the
side may not be found.
