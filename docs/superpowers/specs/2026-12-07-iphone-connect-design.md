# picx — Connect an iPhone: copy to the laptop, carry clean-up back to the phone

Design approved in conversation, 2026-12-07. Scope of this phase: **iPhone on macOS**. Android, Windows and Linux
come later; the device layer is shaped so they slot in beside it.

## Intent

The user wants two things from plugging their phone into the laptop, without copying files by hand:

1. **A clean, complete photo archive on the laptop.** Everything on the phone ends up in a normal picx folder, where
   Similar, Folders, the viewer and the editor already work.
2. **A tidier phone with more free space.** Clean-up done in picx (e.g. "Keep best, delete others") is carried back
   to the phone. A later phase adds "Free up space" (remove phone photos older than N months that are safe on the
   laptop); the user chose to build the clean-up carry-over first.

"Seamless" means: the phone shows up in picx by itself, copying starts by itself, and the only questions picx asks
are the ones that matter (where to keep the photos — once; whether to remove photos from the phone — once per
connection).

## Goals

- The iPhone appears in the picx sidebar under its name while connected (e.g. "Truc’s iPhone").
- On every connection picx copies new photos and videos to the laptop in the background, with progress shown, and
  never copies the same phone item twice.
- Photos the user deletes in picx that came from the phone are offered for removal from the phone the next time it
  is connected, with one confirmation.

## Non-goals (this phase)

- Android, Windows, Linux (the sidebar simply shows no phones there).
- "Free up space" (age-based removal) — next phase.
- Two-way sync: deleting a photo on the phone itself does **not** delete it from the laptop archive.
- Writing anything to the phone other than deletions (no edits, albums, uploads).
- iCloud Photos libraries (the user's phone has iCloud Photos off). With iCloud Photos on, the phone may expose only
  some originals and may refuse deletes; picx should say so plainly, not misbehave, but does not work around it.

## Anti-goals (would make it a failure even if it "works")

- Deleting anything from the phone that the user did not delete in picx, or deleting without the per-connection
  confirmation.
- Deleting from the phone a file that is not the exact item picx copied (e.g. a different photo that reused a name).
- Deleting half of a photo (the edited version without its original, or vice versa).
- A partial or corrupt copy being treated as the archive copy.
- A broken entry left in the phone's Photos app.

## Facts from the spike (real iPhone, this Mac, 2026-12-07)

A throwaway Swift command-line tool using Apple's ImageCaptureCore (what Image Capture uses) showed:

- The phone is found over USB with its name and product kind "iPhone"; no Apple software beyond macOS is needed.
- **Unlock is required.** Opening a session while the phone is locked fails ("Please unlock …", code −9943); the phone
  can also lock itself while connected. After the "access restriction removed" callback, closing and re-opening the
  session works and the full catalog arrives. picx must handle this without user action beyond unlocking.
- The catalog listed all 117 items (848 MB): JPGs, MOVs (one 107 MB), with creation date, size, UTI, and the phone's
  folder (e.g. `202611_a`).
- **Edited photos are two files:** `IMG_E4139.JPG` (edited render) and `IMG_4139.JPG` (original), and the original
  carries sidecars `IMG_4139.AAE` and `IMG_O4139.AAE` (edit instructions).
- Download produced a byte-identical file (same size), file date = capture date.
- **Delete works and is permanent:** `requestDeleteFiles` reported success, the catalog dropped to 117 → the photo was
  gone from the Photos app with no broken entry, and it did **not** go to "Recently Deleted".

## Approaches considered

- **A. Each OS's own photo-import system (chosen).** macOS ImageCaptureCore now; later Windows Portable Devices and
  libgphoto2 on Linux. Deletes go through the phone's photo library, so Photos stays consistent. Cost: one small
  native helper per OS.
- B. libgphoto2 everywhere: one code path, but on macOS it fights the system daemon for the device and on Windows it
  needs a driver swap — not seamless.
- C. Developer channels (Apple's file service, adb): iPhone deletes bypass the Photos library and leave broken entries;
  Android needs USB debugging. Rejected.

## Decisions (as approved)

**Where the copies go**
- First connection of a phone: picx asks once where to keep its photos, suggesting `~/Pictures/<phone name>`; any
  folder works, including an external drive. That folder is added to the library as a normal picx folder.
- Inside it: one subfolder per month the photo was taken, `YYYY-MM` (e.g. `2026-11`). Original file names are kept;
  an edited photo sits next to its original (`IMG_E4139.JPG` beside `IMG_4139.JPG`, plus the `.AAE` files).
- Plain files: usable by other apps and backups; they stay if picx is uninstalled.

**Copying**
- picx must be open (decided): plugging the phone in while picx runs, or opening picx with the phone already plugged
  in, starts the flow. No background agent or login item this phase.
- Starts automatically when the phone is connected and unlocked; copies only items not copied before (by phone
  identity, see below — not by name alone, since names repeat after the phone's counter wraps).
- Each file is written under a temporary name and renamed only after its size matches the phone's size; an unplug
  mid-file leaves no half file in the archive, and the next connection resumes.
- Name collision in the month folder with a different file: keep both (add a suffix), never overwrite.
- Progress in the sidebar ("Copying 34 of 118…"); the library updates as files land.

**Photos the laptop already has** *(my call)*
- On the first connection, a phone item whose full-file SHA-256 matches a file already in the picx library (any folder,
  e.g. an earlier manual import) is **not copied again**; the phone record links to that existing library item, so
  deleting it in picx carries over to the phone like any archive item. *(Review fix:)* only for single-file items — a
  photo with several files (edit, original, Live video, AAE) is always copied whole, since a library copy of one file
  is not an archive of the others. A link holds only while the library file has the same content (content hash and
  size); a different photo later stored at the same path never stands in for the phone photo.

**One photo = one asset group** *(my call)*
- The unit for pairing, copying-as-a-whole and phone deletion is the iPhone asset: every file sharing the asset number
  in the same phone folder — `IMG_E4139.*` (edited render, photo and Live Photo video), `IMG_4139.*` (original photo,
  Live Photo video, HEIC or JPG) and `IMG_4139.AAE` / `IMG_O4139.AAE`. The spike's phone shoots JPG ("Most
  Compatible"), but HEIC and Live Photos must group the same way. Large standalone videos remain their own item.
- *(Review fix:)* On the laptop, `IMG_<n>` is treated as the original of `IMG_E<n>` only with evidence — the iPhone's
  edit file (`IMG_<n>.AAE` / `IMG_O<n>.AAE`) is in the folder and both photos carry the same capture time (copies get
  the capture time as their file date). Other cameras also write `IMG_<n>`; without the evidence both stay photos.

**Edited pairs, on the laptop**
- An iPhone edited pair is shown as **one** photo: the edited version (`IMG_E…`) is what the grid, viewer and Similar
  use; the original and the `.AAE` files are linked files of it, like Live Photo videos and RAW files today. This
  applies to any folder (an iPhone folder imported before this feature has the same pairs), and it stops Similar from
  flagging an edit and its own original as duplicates — today "Keep best, delete others" could trash one half.
- Deleting the photo in picx moves the edited file, the original and the `.AAE` files to the laptop trash together
  (existing linked-file behaviour; the trash dialog lists them).
- Existing libraries *(my call)*: when a rescan turns an `IMG_4139.JPG` that was its own photo into the linked original
  of `IMG_E4139.JPG`, its user data is carried to the edited photo, never silently dropped — rating (higher wins),
  pick/reject (pick wins over none, reject only if both are rejected), albums (union), keywords/notes if any (union).
  picx edits on the original are kept only if the edited photo has none. Similar groups are recomputed.

**Carrying clean-up to the phone**
- picx remembers which library items came from which phone item. When such an item is deleted **in picx** (any picx
  delete: viewer, grid, keep-best), it is marked "removed in picx, still on phone". Files that disappear from the
  laptop by other means (Finder, other apps) are not marked.
- Next time that phone is connected and unlocked, a banner on the phone's sidebar entry/screen says
  "N photos you removed in picx are still on the phone" with **Remove from phone**. Clicking it opens a confirmation
  that says plainly: these are deleted from the iPhone **permanently** (they skip Recently Deleted); the laptop copies
  are in the laptop's trash until it is emptied. Nothing is deleted from the phone without this click.
- Before deleting each item, picx re-reads it **in full** from the phone and compares a SHA-256 of the whole file with
  the SHA-256 recorded at copy time (computed while the file was copied; picx's existing quick `content_hash` — size
  plus first/last 64 KiB — is not strong enough to guard a permanent delete). A mismatch (a different photo reusing
  the name, or a changed item) is skipped and reported, never deleted. *Builder's call (mine): the extra read costs
  time on large videos; correctness of a permanent delete wins.*
- The confirmation lists the items (thumbnails, all ticked); the user can untick any to keep it on the phone. Unticked
  items stay marked and come back next connection. *(My call.)*
- An edited pair is removed from the phone as a whole (edited render, original and edit files). *To verify on the real
  phone during the build: whether deleting the original item removes the whole asset, or each file must be deleted.*
- If the user restores a trashed laptop copy back into the archive before the phone is connected, it is no longer
  marked (the rescan sees it again).
- If a marked item is already gone from the phone (deleted on the phone), the mark is simply cleared.
- Dismissing the banner keeps the marks; it comes back on the next connection.

**Archive folder unavailable** *(my call)*
- If the phone's archive folder is offline (external drive unplugged) or missing, picx does not copy anywhere else: the
  phone entry says "Archive folder not available — reconnect the drive or choose a new folder". Choosing a new folder
  starts using it from then on (nothing is moved). Phone records and removal marks are kept per phone, independent of
  the folder, and survive the folder being removed from the library (removing the folder clears its links; items are
  then simply not marked).

**Deleted outside picx** *(my call)*
- An item whose laptop copy vanished outside picx (Finder) is not re-copied automatically and not marked for phone
  removal. The phone screen shows "N photos on the phone are no longer in the archive — Copy again" so nothing is
  stranded silently.

**Phone states shown in the sidebar**
- Connected + locked: "Unlock your iPhone to continue" — continues by itself after unlock.
- Copying (with counts), Up to date, Disconnected (entry disappears or greys out; the archive folder stays in Folders).
- "Trust this computer" not yet accepted / session refused: a plain hint to unlock and tap Trust.
- iCloud Photos on (detectable as the phone listing far fewer originals or refusing deletes): a plain explanation.

**Phone identity**
- A phone is identified by its device serial / persistent ID, not its name (names change). Each phone has its own
  archive folder; several phones are fine.
- A phone item is identified by (phone folder, file name, capture date, size); the content hash recorded at copy time
  guards deletes.

**Device layer**
- A small native helper (Swift, ImageCaptureCore) ships inside the macOS app and talks to main over JSON lines on
  stdio, like the Python engine. Commands: list devices / watch connect-disconnect-lock events, list catalog, download
  item to path, delete items. Built as a universal binary (arm64 + x86_64) in CI.
- Main owns all policy (what to copy, what to delete, confirmation, records); the helper is a thin device API. Later
  phones/OSes are other helpers speaking the same protocol.
- Test seam: a fake helper that serves a directory as a "phone" (with lock/unlock and delete), enabled only by an env
  var and never in the packaged app, so the whole flow is covered by e2e tests. Real-device behaviour is covered by a
  manual checklist run on the user's iPhone.

## Constraints

- Nothing is ever deleted from the phone without the per-connection confirmation, and only items deleted in picx.
- Laptop deletions still go only to the OS trash (existing rule).
- Copies are verified (size at copy time, content match before phone delete).
- macOS only this phase; the app on other OSes must behave exactly as today.

## Left to the builder

Exact sidebar/banner styling and copy beyond the sentences above, progress UI details, helper protocol field names,
DB table shape for phone records, how the fake helper is wired, retry/back-off on transient USB errors, the
universal-binary build details.

## Real-device results (user's iPhone, 2026-12-07)

- Copy: 217 files (65 items, 52 edit/original pairs, 100 AAE files), all linked to library photos, no duplicates.
- ImageCaptureCore ignores hidden `savedFilename`s; downloads go to a private temp folder and are moved into place.
- AAE files are not in `mediaFiles`; they are sidecars of their photo and are added to the catalog by the helper.
- An unlock is not reported to a waiting session; the helper re-opens it every few seconds.
- Removal of a throwaway photo: confirmed by the user. Not yet checked: removing an edited photo; the Hidden album.

## Android on macOS (2026-12-07)

Same flow as the iPhone, through the same helper: an Android phone set to **PTP (Transfer photos)** is a USB camera to
ImageCaptureCore. In charging or file-transfer mode macOS does not show it at all. Differences:

- Every file is its own photo (no iPhone edit pairs); the phone folder is its full path (`DCIM/Camera`).
- Hidden files and folders are skipped: `.thumbnails`, and `.trashed-…` files in the phone's own trash.
- A phone that lists nothing is treated as locked, never as empty (so pending removals are not forgotten).
- Any USB camera in PTP mode is accepted, so a digital camera shows up too.
- Checked on a Nokia 7.2: list and copy. Not yet checked: removal, locking while connected.
