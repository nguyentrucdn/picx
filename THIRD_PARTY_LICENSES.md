# Third-party licenses

## Photo analysis engine (bundled Python runtime)

- CPython 3.12 — PSF License
- numpy — BSD-3-Clause
- Pillow — MIT-CMU (HPND); bundled libjpeg-turbo, libpng, libwebp, libtiff, zlib (permissive licenses)
- onnxruntime — MIT
- tokenizers (Hugging Face) — Apache-2.0
- PyInstaller bootloader — GPL-2.0 with a special exception permitting distribution of bundled applications

## Models

- CLIP ViT-B/32 image and text encoders and tokenizer (OpenAI, quantized ONNX by Xenova) — MIT
- YuNet face detector (OpenCV Zoo) — MIT
- SFace face recognition (OpenCV Zoo) — Apache-2.0
- MediaPipe Face Landmarker face-mesh and blendshape models (Google), converted to ONNX — Apache-2.0

See `engine/models/NOTICE.md` for sources.

## Data

- Place names (`resources/places/places.tsv.gz`): towns of 1,000 people or more, regions and countries from
  [GeoNames](https://www.geonames.org), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/);
  reduced to names, coordinates and sizes by `scripts/build-places.mjs`.

## Electron app

Production dependencies bundled with picx. Generated with `npx license-checker-rseidelsohn --production --excludePrivatePackages --markdown`.

sharp's libvips (`@img/sharp-libvips-*`) is LGPL-3.0-or-later and is dynamically linked, unmodified, as a separate shared library. No HEVC/H.264 codecs or ffmpeg are bundled; HEIC and video decoding use the operating system and Electron's own media stack.

- [@electron-internal/extract-zip@1.0.11](https://github.com/electron/extract-zip) - MIT
- [@electron-toolkit/preload@3.0.2](https://github.com/alex8088/electron-toolkit) - MIT
- [@electron-toolkit/utils@4.0.0](https://github.com/alex8088/electron-toolkit) - MIT
- [@electron/get@5.1.0](https://github.com/electron/get) - MIT
- [@img/colour@1.1.0](https://github.com/lovell/colour) - MIT
- [@img/sharp-darwin-arm64@0.35.6](https://github.com/lovell/sharp) - Apache-2.0
- [@img/sharp-libvips-darwin-arm64@1.3.5](https://github.com/lovell/sharp-libvips) - LGPL-3.0-or-later
- [@tanstack/react-virtual@3.14.32](https://github.com/TanStack/virtual) - MIT
- [@tanstack/virtual-core@3.19.17](https://github.com/TanStack/virtual) - MIT
- [@types/node@24.19.4](https://github.com/DefinitelyTyped/DefinitelyTyped) - MIT
- [@types/react@19.3.3](https://github.com/DefinitelyTyped/DefinitelyTyped) - MIT
- [argparse@2.0.1](https://github.com/nodeca/argparse) - Python-2.0
- [builder-util-runtime@9.7.0](https://github.com/electron-userland/electron-builder) - MIT
- [chokidar@6.0.0](https://github.com/paulmillr/chokidar) - MIT
- [csstype@3.2.4](https://github.com/frenic/csstype) - MIT
- [debug@4.4.3](https://github.com/debug-js/debug) - MIT
- [detect-libc@2.1.2](https://github.com/lovell/detect-libc) - Apache-2.0
- [electron-updater@6.8.11](https://github.com/electron-userland/electron-builder) - MIT
- [electron@45.6.1](https://github.com/electron/electron) - MIT
- [env-paths@3.0.0](https://github.com/sindresorhus/env-paths) - MIT
- [exifr@7.1.3](https://github.com/MikeKovarik/exifr) - MIT
- [fs-extra@10.1.0](https://github.com/jprichardson/node-fs-extra) - MIT
- [graceful-fs@4.2.12](https://github.com/isaacs/node-graceful-fs) - BlueOak-1.0.0
- [js-yaml@4.3.2](https://github.com/nodeca/js-yaml) - MIT
- [jsonfile@6.2.1](https://github.com/jprichardson/node-jsonfile) - MIT
- [lazy-val@1.0.5](https://github.com/develar/lazy-val) - MIT
- [lodash.escaperegexp@4.1.2](https://github.com/lodash/lodash) - MIT
- [lodash.isequal@4.5.0](https://github.com/lodash/lodash) - MIT
- [ms@2.1.3](https://github.com/vercel/ms) - MIT
- [progress@2.0.3](https://github.com/visionmedia/node-progress) - MIT
- [react-dom@19.3.1](https://github.com/react/react) - MIT
- [react@19.3.1](https://github.com/react/react) - MIT
- [readdirp@5.1.1](https://github.com/paulmillr/readdirp) - MIT
- [sax@1.6.1](https://github.com/isaacs/sax-js) - BlueOak-1.0.0
- [scheduler@0.28.0](https://github.com/react/react) - MIT
- [semver@7.7.4](https://github.com/npm/node-semver) - ISC
- [semver@7.8.6](https://github.com/npm/node-semver) - ISC
- [sharp@0.35.6](https://github.com/lovell/sharp) - Apache-2.0
- [sumchecker@3.0.1](https://github.com/malept/sumchecker) - Apache-2.0
- [tiny-typed-emitter@2.1.0](https://github.com/binier/tiny-typed-emitter) - MIT
- [undici-types@7.24.6](https://github.com/nodejs/undici) - MIT
- [undici@7.30.5](https://github.com/nodejs/undici) - MIT
- [universalify@2.0.1](https://github.com/RyanZim/universalify) - MIT
- [zustand@5.1.0](https://github.com/pmndrs/zustand) - MIT

