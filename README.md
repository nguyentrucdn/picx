# picx

A cross-platform (Windows, macOS, Linux) photo & video manager. It indexes your folders in place,
never modifies originals, and runs everything locally. Phase 1: library, timeline, viewer, video
playback, ratings/flags, albums, search, and trash with Live Photo / RAW companions.

Search finds photos by what is in them ("beach", in English), and Collections gathers photos by topic. Both run on
your computer; see `docs/topic-quality.md` for how accurate the topics are.

Design: `docs/superpowers/specs/2026-12-06-picx-photo-manager-design.md`

## Develop

```bash
npm install
npm run dev        # run the app with hot reload
npm test           # unit tests (vitest)
npm run build      # typecheck + production build
npm run e2e        # end-to-end tests against the built app (run build first)
npm run dist       # installers into dist/ for the current OS
```

HEIC photos are decoded by the operating system: macOS natively, Windows with the
"HEIF Image Extensions" + "HEVC Video Extensions" from the Microsoft Store, Linux with
`heif-convert` (libheif-examples) installed.
