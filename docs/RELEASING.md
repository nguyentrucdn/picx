# Releasing picx

## One-time setup: signing secrets

Add these as GitHub Actions secrets (Settings → Secrets and variables → Actions) of `nguyentrucdn/picx`.
Without them the release still builds, unsigned, with a warning in the run.

| Secret | What |
|---|---|
| `MAC_CSC_LINK` | Developer ID Application certificate exported as .p12, base64-encoded (`base64 -i cert.p12`) |
| `MAC_CSC_KEY_PASSWORD` | Password of that .p12 |
| `APPLE_ID` | Apple ID email used for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password for that Apple ID (appleid.apple.com) |
| `APPLE_TEAM_ID` | 10-character Apple Developer team ID |
| `WIN_CSC_LINK` | Windows code-signing certificate (.pfx), base64-encoded |
| `WIN_CSC_KEY_PASSWORD` | Password of that .pfx |

Unsigned consequences: macOS Gatekeeper blocks the app until the user allows it in System Settings,
and the in-app updater can't install updates on macOS (it sends people to the release page instead).
A macOS certificate without the `APPLE_*` notarization secrets gives a signed but un-notarized build,
which Gatekeeper treats like an unsigned one; the workflow warns about it. Only a signed **and**
notarized macOS build is marked (`picxSelfUpdate` in its package.json) as able to update itself.
Windows SmartScreen warns on unsigned installers.

## Each release

1. Bump `version` in `package.json` (e.g. `0.2.0`) and commit.
2. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The `release` workflow builds each target on its own runner — macOS Apple Silicon (`macos-latest`),
   macOS Intel (`macos-15-intel`), Windows, Linux (AppImage, .deb) — because sharp and the CV engine are
   native binaries that can't be cross-built. Each job checks the engine contains no OpenCV/FFmpeg and
   smoke-tests the packaged app (`scripts/check-packaged-app.mjs`: loads sharp and starts the engine
   with the app's own executable). A final job merges the two macOS `latest-mac.yml` files and creates
   one **draft** release with every installer and update file.
4. Test the draft's installers, write release notes, then **Publish** the draft. Only published
   releases are offered by the in-app update check.

## How updates reach people

- picx checks `github.com/nguyentrucdn/picx/releases` 10 s after launch and then daily, only when
  "Check for updates automatically" is on (Settings → Updates). Nothing else in the app uses the network.
- Downloads start only when the user clicks **Download**; installation only on **Restart to update**.
- Windows (NSIS), signed macOS and Linux AppImage update themselves. Unsigned macOS and `.deb`
  installs show **Get it**, which opens the release page.

## Local builds

`npm run dist` builds the DMG and zip for this Mac's own architecture only; then
`node scripts/check-packaged-app.mjs` smoke-tests the result. It signs only if a Developer ID certificate is in your
keychain, and notarizes only if the `APPLE_*` variables are set in your shell.
