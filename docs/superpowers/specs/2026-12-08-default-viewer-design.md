# picx as the computer's default photo and video viewer — design

Status: approved 2026-12-08. **(call)** marks Claude's proposals; the rest was agreed in conversation.

**Intent.** Double-click a photo or video anywhere on the computer and see it in picx. Below, “photo” covers both unless
videos are named.

**Fails if** opening a photo adds, analyzes, changes or deletes anything; if it is slow because the library starts first;
or if picx takes over photo types without the user choosing it.

## Approaches
1. **Just show photos from outside the library (chosen)**, in a simple window.
2. Add the photo's folder to the library: every feature works, but opening one photo in Downloads imports all of it.

For building it: a **small separate viewer (call)**, because the existing one needs a library entry for every photo. Making
that one work without the library would put ratings, edits and collections at risk.

## What the user sees
- **Photo in the library:** picx's main window opens on it, in the normal viewer.
- **Photo elsewhere:** a quick window: the photo, its name, "3 of 40", zoom as in the normal viewer, full screen.
  ←/→ go through the photos in that folder, by name **(call)**. Esc closes it **(call)**.
- **Several opened at once:** ←/→ go through those instead, always in the quick window **(call)**.
- Opening another photo reuses the quick window **(call)**.
- **Add folder to picx:** adds that folder to the library and opens the photo in the main window.
  **Show in Finder / Explorer.** **Open picx** (the library) **(call)**.
- A missing or unreadable photo shows a message; ←/→ still work.
- **Videos** play at once, with the normal controls; Space plays and pauses **(call)**. ←/→ move between files, as in the normal viewer.
- A Live Photo's short clip is skipped, as in the library, unless it is the file that was opened **(call)**.
- A video picx can't play (some HEVC, MKV and older formats) says so and offers **Open in another app**: QuickTime Player
  on Mac, the "Open with" chooser on Windows, the file manager on Linux **(call)**. The main viewer's "Open in default
  player" changes the same way: with picx as the default it would just reopen picx.
- No rating, editing or deleting here **(call)**.
- If picx was closed, only the quick window opens. Folder scanning, analysis and phone copying wait until the library
  window opens **(call)**.

## Making it the default
- picx is offered under **Open with** for JPEG, PNG, WebP, HEIC/HEIF, GIF and TIFF, and MP4, MOV, M4V, WebM and MKV; installing it changes no default.
- Settings → **Default viewer**, photos and videos chosen separately **(call)**:
  - Mac: **Use for photos** and **Use for videos**, which asks macOS (macOS may ask the user to confirm); if refused, the Finder steps.
  - Windows: opens Windows' Default apps settings. Linux: the steps.
- HEIC opens only where the computer can already decode it, as in the library.

## How it works
- Document types in Info.plist (Mac rank Alternate; Linux MIME types); Windows registers as a *capable* app, per user.
- Main gathers files from `open-file` (Mac), the command line and `second-instance`, including ones that arrive before
  startup finishes. The library is looked up by real path.
- Main lists the folder and serves photos as `picx://quick/<token>`. The window can't ask for any other file.
  HEIC and TIFF are converted to temporary files, deleted on exit.
- On Mac the default is set by the existing native helper.

## Checks
Tests first: file arguments, early opens, library lookup, folder order, unknown tokens refused, nothing written to the library.
End to end: open outside / inside the library, arrows, HEIC/TIFF, a video plays and seeks, an unplayable video, missing file, Add folder, second open while running.
The user tries it on their Mac. Windows and Linux: automated tests only; nobody has tried the registration by hand.

## Left to the builder
Window look, component structure, installer script.
