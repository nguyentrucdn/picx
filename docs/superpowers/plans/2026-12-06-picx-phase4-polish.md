# picx Phase 4 — Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make picx releasable: a Settings screen (analysis, privacy, updates, storage, library upkeep), opt-in local crash reports, auto-update from GitHub Releases, signing/notarization wired into CI, 100k-library performance budgets, and the user-visible deferred minors from phases 1–3.

**Architecture:** Settings live in the existing `settings` table behind one typed accessor (`src/main/settings.ts`) and two IPC calls. Updates go through an `UpdateService` that wraps electron-updater behind an injected interface (testable without network) and only ever touches the network when the user's "Check for updates automatically" is on or they press "Check now". Cache upkeep is pure file-system code over `<userData>/cache` keyed by the hashes/versions the DB still references. CI gains a tag-triggered release workflow that signs when secrets exist and stays unsigned otherwise.

**Tech Stack:** existing Electron/React/node:sqlite/sharp stack; `electron-updater` (MIT).

**Spec:** `docs/superpowers/specs/2026-12-06-picx-photo-manager-design.md` (§4 anti-goals, §5.1 public release, §10 phase 4)

## Global Constraints

- Privacy (§5.1): no telemetry; the only network call is the update check, which can be turned off. Crash reports are opt-in and written to a local folder only (`uploadToServer: false`).
- Update feed: GitHub Releases of `nguyentrucdn/picx` (electron-builder `publish: github`). Updates download only after the user clicks "Download", install on "Restart to update" (no silent installs).
- Platforms that cannot self-update (unsigned macOS build, Linux .deb) show "A new version is available" with a "Get it" button that opens the release page instead.
- Signing: macOS Developer ID + notarization when `CSC_LINK`/`APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` secrets exist; Windows when `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` exist; otherwise unsigned (dev builds may be unsigned).
- Settings keys and defaults: `auto_analysis` = on, `grouping_strictness` = normal (both exist), `check_updates` = on, `crash_reports` = off.
- Cache cleanup removes only files under `<userData>/cache`; "Remove missing items" deletes library rows (never files) for media with status `missing`, after confirmation.
- Copy (exact): sidebar "Settings"; sections "Analysis", "Privacy", "Updates", "Storage", "Library"; buttons "Check now", "Download", "Restart to update", "Get it", "Clean up cache", "Remove missing items"; toggle labels "Analyse new photos automatically", "Check for updates automatically", "Save crash reports on this computer".

## Review Focus

1. **Update check while offline / feed missing / rate-limited**: shows "Couldn’t check for updates." and retries at the next interval; never a modal error, never a crash. Test in Task 3.
2. **Update check disabled**: no network request at all (no electron-updater call) — Task 3 asserts the fake updater was never called.
3. **Cache cleanup during a running thumbnail/analysis job or an open editor**: must not delete the current derivatives of any existing media (current hash, current edit version); a request for a removed file regenerates it. Test in Task 2.
4. **Settings value from an older/newer app version** (unknown or malformed value in the table): falls back to the default, never throws. Test in Task 1.
5. **100k library with filters (stacks + edited + text)**: count, page and timeline queries stay under budget on CI-class hardware (count < 150 ms, page < 100 ms, timeline < 200 ms). Test in Task 5.

---

### Task 1: Settings model, IPC and Settings screen (+ opt-in crash reports)

**Files:** `src/main/settings.ts`, `src/main/ipc.ts`, `src/main/index.ts` (crash reporter), `src/shared/{types,api}.ts`, `src/renderer/src/components/SettingsView.tsx`, `Sidebar.tsx`, `App.tsx`, `store.ts`; **Test:** `tests/main/settings.test.ts`, `e2e/settings.spec.ts`
**Interfaces:** `interface AppSettings { autoAnalysis: boolean; groupingStrictness: Strictness; checkUpdates: boolean; crashReports: boolean }`; `getSettings(db): AppSettings`; `updateSettings(db, patch: Partial<AppSettings>): AppSettings` (validates each field; ignores unknown keys; malformed stored values → default). IPC `getSettings()`, `updateSettings(patch)`, `openCrashFolder()`, `appInfo(): {version, platform, canSelfUpdate}`. Existing `getAutoAnalysis`/`getStrictness` read through `getSettings`. Crash reporter started at launch only when `crashReports` is on (takes effect next launch; UI says so).
- [ ] Tests: defaults; round-trip; malformed stored value (`'maybe'`) → default; unknown patch keys ignored; strictness validation. e2e: open Settings, toggle "Check for updates automatically", relaunch-free reload shows it persisted. FAIL → implement → PASS → commit.

### Task 2: Storage and library upkeep

**Files:** `src/main/cacheUpkeep.ts`, IPC `cacheUsage()`, `cleanCache()`, `removeMissing()`, `countMissing()`, Settings Storage/Library sections; **Test:** `tests/main/cacheUpkeep.test.ts`
**Interfaces:** `cacheUsage(userData): Promise<{bytes: number; files: number}>`; `cleanCache(db, userData): Promise<{removed: number; freedBytes: number}>` — removes thumbs/previews/fullres whose hash no media row has, and edited derivatives whose `<hash>-e<v>` is not the current (content_hash, edit version) of some media; leaves everything else; `removeMissing(db): number`.
- [ ] Tests: referenced files kept (incl. current edited version), orphaned hash removed, old edit version removed, unrelated files outside `cache/` untouched, missing rows removed with cascade of edits/album membership. FAIL → implement → PASS → commit.

### Task 3: Auto-update

**Files:** `src/main/updates.ts`, `src/main/index.ts`, IPC `checkForUpdates()`, `downloadUpdate()`, `installUpdate()`, `openReleasePage()`, event `picx:update-status`; `src/renderer/src/components/UpdateBanner.tsx`, Settings Updates section; `electron-builder.yml` (`publish: github`); `package.json` (`electron-updater`); **Test:** `tests/main/updates.test.ts`
**Interfaces:** `type UpdateState = {state:'idle'|'checking'|'none'|'available'|'downloading'|'ready'|'error'; version?: string; percent?: number; message?: string}`; `class UpdateService { constructor(updater: UpdaterLike, opts:{enabled():boolean; canSelfUpdate:boolean; now?():number}); start(): void /* first check after 10 s, then every 24 h, only when enabled */; check(manual:boolean): Promise<void>; download(); install(); stop(); state: UpdateState; on('status', cb) }`. `canSelfUpdate` = packaged && !(mac unsigned) && !deb. Errors → `{state:'error', message:'Couldn’t check for updates.'}`.
- [ ] Tests (fake updater + fake timers): disabled → updater never called (review focus 2); enabled → check after 10 s and every 24 h; network error → error state, next interval retries (focus 1); available → download only on `download()`; `canSelfUpdate=false` → available state carries the release URL and `download()` is a no-op. FAIL → implement → PASS → commit.

### Task 4: Signing and release CI

**Files:** `electron-builder.yml`, `build/entitlements.mac.plist`, `.github/workflows/release.yml`, `.github/workflows/build.yml`, `docs/RELEASING.md`, `scripts/check-engine-bundle.mjs`
**Behaviour:** release workflow on tag `v*`: matrix build (mac arm64+x64, win, linux), signing/notarization env from secrets when present, `electron-builder --publish always` to a draft GitHub release. Build workflow also runs `scripts/check-engine-bundle.mjs` (fails if `engine/dist` contains cv2 or libav* — phase 2 deferred minor). `RELEASING.md` lists the secrets and steps.
- [ ] Verify: `npx electron-builder --dir` still works unsigned locally; `check-engine-bundle` passes on the current bundle and fails on a planted `libavcodec` file; workflow YAML parses. Commit.

### Task 5: 100k performance budgets

**Files:** `tests/library/groupsPerf.test.ts` (extend), `src/main/library/media.ts`, `src/main/db/schema.ts` (indexes, migration v5 if needed)
- [ ] Tests at 100k rows: count/page/timeline with `{stacks:true}`, `{edited:true}`, `{text:'img'}` and combined, budgets per Review Focus 5 (median of 3 runs to avoid load flakes). Profile with `EXPLAIN QUERY PLAN`; add indexes/rewrites until green. Commit.

### Task 6: Deferred minors (user-visible)

**Files:** as named per item; **Test:** one test per item where a unit or e2e test can pin it.
- Editor/export: Escape cannot dismiss the export dialog while exporting; ImageBitmaps closed on replace/unmount; lost-context `maxTextureSize` never yields a 1×1 source; `exportImage` validation (own-key format check, finite quality, dir must be the original's folder or one returned by `chooseExportFolder`), no extra Buffer copies; downscale note reports the graphics limit; choosing a crop aspect reshapes the crop immediately and aspect-locked top/left handles keep the opposite edge fixed; straighten shows one decimal; `saveEdits` writes derivatives before committing the row.
- Library/review: trash dialog's confirm disabled until the companion summary loads; review key handler ignores keys while a dialog or button has focus; Similar list paginates beyond 200 groups; rejected photos never become a stack cover.
- [ ] Tests per item, FAIL → fix → PASS; commit.

### Task 7: Final checks

- [ ] `npm test`, `npm run engine:test`, `npm run build`, `npx playwright test`; `npm run dist` on macOS, verify Settings and the update check (disabled → no request) in the packaged app. Commit.
