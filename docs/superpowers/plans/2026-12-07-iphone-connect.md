# Connect an iPhone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A connected iPhone shows up in picx, its photos are copied into a laptop archive folder automatically, and photos deleted in picx are offered for permanent removal from the phone once per connection.

**Architecture:** A thin native helper (Swift, ImageCaptureCore) exposes the phone over the same newline-delimited JSON protocol the engine uses (`RpcClient`). Main owns all policy in `src/main/phone/`: records (which phone item became which library file, SHA-256, removal marks), the copy queue and the removal flow. A fake helper (Node script serving a directory as a phone) drives unit and e2e tests; the real helper is checked by hand on the user's iPhone. Edited iPhone pairs become one library item through the scanner's pairing.

**Tech Stack:** existing Electron/React/node:sqlite stack; Swift 6 + ImageCaptureCore for the helper (Command Line Tools, no Xcode project); no new npm/Python dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-iphone-connect-design.md`

## Global Constraints

- Nothing is deleted from the phone except items deleted **in picx**, and only after the per-connection confirmation with each item ticked.
- Before each phone delete: re-download the item in full and compare SHA-256 with the value recorded at copy time; mismatch → skip and report.
- A phone "item" is an asset group: all files with the same asset number in the same phone folder (`IMG_E4139.*`, `IMG_4139.*`, `IMG_4139.AAE`, `IMG_O4139.AAE`); copied and deleted as a whole.
- Archive layout: `<archive>/<YYYY-MM>/<original name>` (local capture month); temp name `.<name>.picx-part`, renamed only when size matches; collisions get ` (2)`, ` (3)` … before the extension; never overwrite.
- Default archive folder suggestion: `~/Pictures/<phone name>`.
- Copy text (exact): "Unlock your iPhone to continue"; "N photos you removed in picx are still on the phone"; button "Remove from phone"; "Archive folder not available — reconnect the drive or choose a new folder"; "N photos on the phone are no longer in the archive"; button "Copy again". Confirmation must say the phone copies are deleted **permanently** (they skip Recently Deleted) and the laptop copies stay in the laptop's trash until it is emptied.
- picx must be running; no login item / background agent. macOS only; on other OSes no helper is started and the UI shows no phones.
- Test seam `PICX_PHONE_HELPER` (path to a helper command) is ignored when `app.isPackaged`.

## Review Focus

1. **A different photo reusing a name** (phone counter wrapped, or item replaced) is never deleted: hash mismatch skips it. Task 5.
2. **Unplug or lock mid-copy / mid-removal**: no half file in the archive, no item marked copied, removal stops cleanly and resumes next connection. Tasks 4, 5.
3. **Existing originals turned into companions keep their user data** (rating, flag, albums, edits, review decisions) — never dropped by a rescan. Task 2.
4. **Deleting one half of a pair**: trashing the edited photo trashes the original + AAE; the phone removal deletes every file of the asset. Tasks 1, 5.
5. **A photo the library already has** (identical bytes in another folder) is linked, not copied; deleting it in picx marks the phone item. Task 4.

---

### Task 1: iPhone asset grouping in the scanner
**Files:** `src/main/scan/pairing.ts`, `src/shared/types.ts` (`CompanionRole` += `'original'`), `src/main/db/schema.ts` (migration: rebuild `companions` with the new CHECK), `engine/tests/fixtures/schema.sql` (`UPDATE_SCHEMA=1`); **Test:** `tests/scan/pairing.test.ts`
**Produces:** `assetKey(path): string | null` — `dir + "\0" + number` for names matching `/^IMG_([EO]?)(\d{4})\.\w+$/i`, else null; pairing makes `IMG_E<n>.<photo>` the primary when present, and attaches `IMG_<n>.<photo>` as `role:'original'`, every `.MOV` ≤ `LIVE_VIDEO_MAX_BYTES` of either as `live_video`, and `IMG_<n>.AAE`/`IMG_O<n>.AAE` as `aae`.
- [ ] Tests: edited+original JPG → one primary `IMG_E4139.JPG` with `original` + 2 `aae`; HEIC + Live MOVs for both halves → one primary, 2 live videos; original only → unchanged (primary, AAEs attached — including `IMG_O` prefix, which today is missed); large `.MOV` stays its own primary; non-iPhone names unchanged; same number in different folders not merged. FAIL → implement → PASS (incl. `schemaDump` after fixture update) → commit.

### Task 2: Carry user data when a photo becomes a companion
**Files:** `src/main/scan/scanner.ts`, `src/main/library/merge.ts` (new); **Test:** `tests/library/merge.test.ts`, `tests/scan/scanner.test.ts`
**Produces:** `mergeUserData(db, fromId, toId): void` — rating = max; flag = pick if either is pick, reject only if both reject, else none; album_items union; review_decisions/group_constraints moved where `toId` has none; `edits` moved only if `toId` has none. Scanner calls it before deleting a media row whose path is now a companion of another primary in the same scan.
- [ ] Tests: each rule above; scanner rescan of a folder that gains `IMG_E4139.JPG` next to a rated, picked, album-listed `IMG_4139.JPG` → the edited item carries rating/pick/album, the old row is gone, its path is a companion. FAIL → implement → PASS → commit.

### Task 3: Phone records
**Files:** `src/main/db/schema.ts` (migration), `src/main/phone/records.ts` (new), fixture update; **Test:** `tests/phone/records.test.ts`
**Produces:** tables `phones(id, device_key UNIQUE, name, archive_path NULL, last_seen)` and `phone_items(id, phone_id, item_key, files JSON, sha256 JSON, media_id NULL REFERENCES media ON DELETE SET NULL, state CHECK IN ('copied','linked','removed_in_picx','gone_from_laptop'), UNIQUE(phone_id,item_key))`. Functions: `upsertPhone(db, deviceKey, name): Phone`; `setArchive(db, phoneId, path)`; `itemKey(folder, assetNumber|name, capturedAt, totalSize): string`; `recordCopied(db, phoneId, key, files, sha256, mediaPath)` (resolves media id by path, lazily via `linkPending` after scan); `findLibraryMatch(db, sha256, size): number | null`; `markTrashed(db, mediaIds)` (→ `removed_in_picx`); `onRescan(db)` (media row back → `copied`; media vanished not via picx → `gone_from_laptop`); `pendingRemovals(db, phoneId)`; `strandedItems(db, phoneId)`; `clearMark(db, itemId)`.
- [ ] Tests: upsert keeps id across renames; trashed media → removed_in_picx, media deleted via rescan (Finder) → gone_from_laptop; restored file → copied again; removing the folder clears media links but keeps items; `findLibraryMatch` matches only full-hash equal + same size. FAIL → implement → PASS → commit.
- [ ] Hook `markTrashed` into `trashMedia` callers in `ipc.ts` (the only picx delete path) — test in `tests/main/trash.test.ts`: trashing a phone-linked item marks it; trashing a non-phone item changes nothing.

### Task 4: Helper protocol, fake helper, copy service
**Files:** `src/main/phone/protocol.ts` (types), `src/main/phone/service.ts` (new `PhoneService`), `src/main/phone/archive.ts` (path/temp/collision helpers), `scripts/fake-phone.mjs` (fake helper), `src/main/index.ts`, `src/main/ipc.ts`, `src/shared/api.ts`, `src/shared/types.ts`; **Test:** `tests/phone/archive.test.ts`, `tests/phone/service.test.ts`
**Produces:** helper protocol over `RpcClient`: events `device` `{key,name,state:'locked'|'untrusted'|'ready'|'gone'}`, `catalog` `{key, items:[{folder,name,size,captured,uti}]}`; calls `download {key, folder, name, dest}` → `{size}`, `delete {key, files:[{folder,name}]}` → `{deleted, failed}`. Fake helper serves `PICX_FAKE_PHONE_DIR` (subfolders = phone folders), supports a `lock` file toggle, `delete`, and `PICX_FAKE_PHONE_FAIL_AFTER=n` (drop connection after n bytes). `PhoneService`: groups catalog into assets, copies missing assets (download → temp → size check → SHA-256 → rename → `recordCopied`), links library matches, emits `EVT_PHONE_STATUS` `{phones:[{id,name,state:'locked'|'needs-archive'|'archive-unavailable'|'copying'|'ready', done,total, pendingRemovals, stranded}]}`; IPC `phoneStatus()`, `setPhoneArchive(phoneId, path|null)` (null → native folder picker defaulting to `~/Pictures/<name>`), `copyAgain(phoneId)`.
- [ ] Unit: archive path by local month; collision suffixes; temp never visible to the scanner (`.`-prefixed ignored by `walk` — assert); service against the fake helper: first connection asks for archive, copies all, second connection copies nothing; already-in-library item linked not copied; failure mid-file leaves no file and no record, retry completes; locked → no copying until unlocked. FAIL → implement → PASS → commit.

### Task 5: Removal from the phone
**Files:** `src/main/phone/service.ts`, `src/main/ipc.ts`, `src/shared/api.ts`; **Test:** `tests/phone/service.test.ts`
**Produces:** IPC `phoneRemovals(phoneId)` → `[{itemId, name, capturedAt, thumbPath|null}]`; `removeFromPhone(phoneId, itemIds)` → `{removed, skipped:[{itemId, reason:'changed'|'gone'|'failed'}]}` — per item: re-download every file to a temp dir, SHA-256 compare, then one `delete` with all files of the asset; `gone` clears the mark.
- [ ] Tests: happy path removes all files of an edited pair; a replaced file with the same name → skipped `changed`, still on fake phone; item already gone → mark cleared; unplug mid-run → remaining items stay marked; nothing is deleted for unticked ids. FAIL → implement → PASS → commit.

### Task 6: Phone UI
**Files:** `src/renderer/src/components/Sidebar.tsx`, `src/renderer/src/components/PhoneView.tsx` (new), `src/renderer/src/components/PhoneRemoveDialog.tsx` (new), `src/renderer/src/store.ts`, `App.tsx`, CSS; **Test:** `e2e/phone.spec.ts` (fake helper via `PICX_PHONE_HELPER`)
- [ ] e2e: phone appears in sidebar by name; first connection asks for the folder (stubbed dialog) → files appear in `YYYY-MM` folders and in Folders; locked shows "Unlock your iPhone to continue" then continues; trash a copied photo in picx → reconnect → banner count → dialog lists it ticked, untick one → Remove → only the ticked item gone from the fake phone, the unticked one still pending; Finder-deleted file → "Copy again" restores it; archive folder removed → "Archive folder not available…". Helper reports `untrusted` (session refused) → hint "Unlock your iPhone and tap Trust"; delete refused (iCloud Photos on) → plain explanation, marks kept. FAIL → implement → PASS → commit.

### Task 7: Real macOS helper
**Files:** `native/phone-mac/main.swift`, `scripts/build-phone-helper.mjs` (`swiftc` for arm64 + x86_64, `lipo` → `native/phone-mac/dist/picx-phone`), `package.json` (`phone:build`), `electron-builder.yml` (`mac.extraResources` → `phone/picx-phone`), `src/main/phone/service.ts` (resolve path), `.github/workflows/*.yml` (build on macOS), `docs/phone-manual-check.md`; **Test:** `tests/phone/protocol.test.ts` (golden JSON lines parsed by both fake and real helper's `--self-test` output)
- [ ] Port the spike: browse, reopen session on unlock, catalog event, download to dest, delete with `requestDeleteFiles`; device key = `persistentIDString`/serial. `--self-test` prints protocol samples. CI builds it on macOS jobs; packaged-app check asserts the helper exists on mac.
- [ ] Manual checklist on the user's iPhone (they run it with me): connect locked → unlock → copy all 117; disconnect mid-copy; delete one throwaway photo in picx → reconnect → remove; verify Photos app; verify whether deleting the original removes the whole edited asset (record finding in the spec). Commit.

### Task 8: Final checks
- [ ] `npm test`, `npm run engine:test`, `npm run build`, `npx playwright test`, `npm run dist`; packaged smoke check with the real phone.
