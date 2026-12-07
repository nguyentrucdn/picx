// Fails when the packaged CV engine contains OpenCV or FFmpeg (licensing: no bundled codecs, §7.5), or parts it doesn't
// use that only make it bigger (AVIF, build-time onnx).
import { readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

const root = process.argv[2] ?? 'engine/dist/picx-engine'
const FORBIDDEN = /(^|[\\/])(cv2|opencv[^\\/]*)([\\/]|$)|libav(codec|format|util|filter|device)|libsw(scale|resample)|ffmpeg|libopencv|libavif|[\\/]onnx[\\/]/i

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    yield p
  }
}

let bad = []
try {
  bad = [...walk(root)].map((p) => relative(root, p)).filter((p) => FORBIDDEN.test(p))
} catch (err) {
  console.error(`check-engine-bundle: cannot read ${root}: ${err.message}`)
  process.exit(2)
}
if (bad.length) {
  console.error(`check-engine-bundle: forbidden files in ${root}:\n  ${bad.join('\n  ')}`)
  process.exit(1)
}
console.log(`check-engine-bundle: ok (${root})`)
