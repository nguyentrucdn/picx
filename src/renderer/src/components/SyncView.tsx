import qrcode from 'qrcode-generator'
import { useMemo, useState } from 'react'
import { useFolders, usePhoneSync } from '../lib/hooks'
import { items } from '../lib/syncLine'
import { errorText } from '../store'
import { Confirm } from './Confirm'

function Qr(props: { text: string }): React.JSX.Element {
  const { path, size } = useMemo(() => {
    const q = qrcode(0, 'M')
    q.addData(props.text)
    q.make()
    const n = q.getModuleCount()
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`
    return { path: d, size: n + 8 }
  }, [props.text])
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code to open on your iPhone" shapeRendering="crispEdges" data-testid="sync-qr">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/** Send new photos and videos to an iPhone over Wi-Fi: code to scan, which folders, and how it's going. */
export function SyncView(): React.JSX.Element {
  const s = usePhoneSync(5000) // the computer's address can change while this is open
  const [folders] = useFolders()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)

  const run = async (f: () => Promise<void>): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      await f()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="main phone-screen sync-screen" data-testid="sync-screen">
      <div className="toolbar">
        <h1>Send to phone</h1>
      </div>
      <div className="phone-body">
        {s && !s.on && (
          <div className="phone-state">
            <p>Send new photos and videos from picx to your iPhone over Wi-Fi, without iCloud, a cable or an app. Scan a code with your phone, then save what you want to Photos.</p>
            <p className="muted">The photos waiting to be sent are available on your local network to a phone that has scanned your code. Your computer may ask whether picx can accept connections: choose Allow.</p>
            <button className="primary" disabled={busy} onClick={() => void run(() => window.picx.setPhoneSync(true))}>
              Set up
            </button>
          </div>
        )}
        {s?.error && s.on && <div className="error">{s.error}</div>}
        {error && <div className="error">{error}</div>}
        {s?.on && (
          <>
            <div className="phone-state">
              <h2>Folders to send</h2>
              {folders?.length === 0 && <p>Add a folder to picx first.</p>}
              {folders?.map((f) => (
                <label key={f.id} className="sync-folder">
                  <input type="checkbox" disabled={busy} checked={s.folders.includes(f.path)} onChange={(e) => void run(() => window.picx.setPhoneSyncFolder(f.path, e.target.checked))} />
                  <span className="path">{f.path}</span>
                </label>
              ))}
              <p className="muted">Photos and videos you add from now on are sent. Those that came from your phone aren’t sent back.</p>
              {s.existing > 0 && (
                <button disabled={busy} onClick={() => setAsking(true)}>
                  Also send the {items(s.existing)} already there…
                </button>
              )}
            </div>
            {s.url && (
              <div className="phone-state sync-setup">
                <Qr text={s.url} />
                <div>
                  <h2>Save on your iPhone</h2>
                  <ol>
                    <li>Connect the iPhone to the same Wi-Fi as this computer.</li>
                    <li>Scan this code with its Camera app, and open the page in Safari.</li>
                    <li>
                      The first time, Safari says the connection isn’t private, because the page comes from this computer. Tap <b>Show Details</b>, then <b>visit this website</b>.
                    </li>
                    <li>
                      Tap <b>Save</b>, then <b>Save Images</b>.
                    </li>
                  </ol>
                  <p className="muted">Scan again whenever you want to save more. Don’t share this code.</p>
                </div>
              </div>
            )}
            <div className="phone-state" data-testid="sync-status">
              <p>
                {s.waiting ? `${items(s.waiting)} waiting to be sent.` : 'Nothing is waiting to be sent.'} {s.sent > 0 && `${items(s.sent)} sent so far.`}
              </p>
              {s.unsupported > 0 && <p className="muted">{items(s.unsupported)} can’t be sent: the iPhone’s Photos app can’t show them, or their edits couldn’t be prepared.</p>}
              <p className="muted">{s.lastSync ? `Your phone last connected ${new Date(s.lastSync).toLocaleString()}.` : 'Your phone hasn’t connected yet.'} Keep picx open and the computer awake while you save.</p>
              <div className="sync-actions">
                <button disabled={busy} title="Phones that scanned the old code can no longer connect" onClick={() => void run(() => window.picx.phoneSyncNewCode())}>
                  New code
                </button>
                <button disabled={busy} onClick={() => void run(() => window.picx.setPhoneSync(false))}>
                  Turn off
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      {asking && s && (
        <Confirm
          title={`Send ${items(s.existing)} to your phone?`}
          confirmLabel="Send"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false)
            void run(() => window.picx.phoneSyncExisting())
          }}
        >
          <p>They are added to the iPhone’s Photos app and take up space there.</p>
        </Confirm>
      )}
    </div>
  )
}
