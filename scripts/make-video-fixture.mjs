// Generates e2e/fixtures/clip.webm (2 s animated canvas) using Electron's MediaRecorder.
// Run: npx electron scripts/make-video-fixture.mjs
import { app, BrowserWindow } from 'electron'
import { writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'e2e', 'fixtures', 'clip.webm')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  await win.loadURL('about:blank')
  const b64 = await win.webContents.executeJavaScript(`new Promise((resolve) => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240
    const ctx = c.getContext('2d')
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' })
    const chunks = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.onstop = async () => {
      const buf = new Uint8Array(await new Blob(chunks).arrayBuffer())
      let s = ''; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i])
      resolve(btoa(s))
    }
    let f = 0
    const draw = () => { ctx.fillStyle = 'hsl(' + (f * 6 % 360) + ',60%,50%)'; ctx.fillRect(0, 0, 320, 240)
      ctx.fillStyle = '#fff'; ctx.fillRect((f * 5) % 320, 100, 40, 40); f++ }
    const t = setInterval(draw, 33); draw(); rec.start(100)
    setTimeout(() => { clearInterval(t); rec.stop() }, 2000)
  })`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, Buffer.from(b64, 'base64'))
  console.log('wrote', out)
  app.quit()
})
