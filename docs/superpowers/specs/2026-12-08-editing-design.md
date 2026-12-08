# Photo and video editing — design

Status: approved 2026-12-08 ("build 1 then 2 then 3"), from the proposal in conversation. Details below are Claude's calls.

**Intent.** Fix photos faster, do simple things to videos, and retouch, without leaving picx.
**Fails if** an original file is ever changed, edits made today look different tomorrow, or the app grows noticeably.

1. **Faster photo editing.** Auto; copy/paste edits (light, colour and detail, never crop or rotation) to many photos;
   sharpness, clarity, noise, whites, blacks, vignette; own presets; histogram; more crop shapes.
2. **Simple video editing.** Save a frame as a photo (everywhere). Trim, rotate, mute: saved as a new file, Mac only for
   now, with macOS's own tools (no FFmpeg, see the 2026-12-06 design §7.5). Later: crop, colour, joining.
3. **Retouching.** Spots, red-eye, leaning buildings (perspective), markup (text, arrow, blur), a lighten/darken brush.

Not now: AI editing, RAW, a video timeline.

Photo edits stay parameters stored per photo and rendered by the one WebGL pipeline, so preview, export, copy, print and
share agree. Detail effects are sized relative to the photo, so a small preview and the full export look alike. Edits
saved by older versions keep their look: every new parameter's default does nothing.

## More video editing (asked for 2026-12-08: "build 1, 3 and then 2"; no stabilising)

1. Cut out parts, filmstrip, frame steps, speed, smaller files, volume and fades. 3. Join videos, music, text.
2. Crop, straighten, light and colour.

Videos laid end to end make one timeline; what is kept of it is a list of parts (`src/shared/videoEdits.ts`). The window
previews that; macOS makes the file (`native/phone-mac/video.swift`). Geometry is the photo editor's matrix and colours are a
table drawn by its shader, so both agree. One untouched part is copied without loss; several are re-encoded, because
Chromium plays copied cuts wrongly. HDR stays HDR (HLG); its colours in the preview are only close.
