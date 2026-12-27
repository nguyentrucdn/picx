import { useEffect, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { Confirm } from './Confirm'
import { DefaultViewerSettings } from './DefaultViewerSettings'
import { ModelsSettings } from './ModelsSettings'
import { UpdateActions, updateText, useUpdateStatus } from './UpdateBanner'
import { WatermarksSettings } from './WatermarksSettings'

function size(n: number): string {
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export function Toggle(props: {
  label: string
  checked: boolean
  onChange(v: boolean): void
  testId: string
  hint?: string
}): React.JSX.Element {
  return (
    <label className="setting">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        data-testid={props.testId}
      />
      <span>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </span>
    </label>
  )
}

export function SettingsView(): React.JSX.Element {
  const [s, setS] = useState<AppSettings | null>(null)
  const upd = useUpdateStatus()
  const [info, setInfo] = useState<{ version: string } | null>(null)
  const [usage, setUsage] = useState<{ bytes: number; files: number } | null>(null)
  const [missing, setMissing] = useState<number | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [cleaned, setCleaned] = useState<string | null>(null)
  const [confirmMissing, setConfirmMissing] = useState(false)
  const [stopPeople, setStopPeople] = useState(false)
  const findPeople = async (on: boolean, erase = false): Promise<void> => {
    setStopPeople(false)
    await window.picx.setFindPeople(on, erase)
    setS(await window.picx.getSettings())
  }
  const refreshStorage = (): void => {
    void window.picx.cacheUsage().then(setUsage)
    void window.picx.countMissing().then(setMissing)
  }
  useEffect(() => {
    void window.picx.getSettings().then(setS)
    void window.picx.appInfo().then(setInfo)
    refreshStorage()
    return window.picx.onLibraryChanged(refreshStorage)
  }, [])
  const update = async (patch: Partial<AppSettings>): Promise<void> => {
    setS((cur) => (cur ? { ...cur, ...patch } : cur))
    setS(await window.picx.updateSettings(patch))
  }

  return (
    <div className="main">
      <div className="toolbar">
        <h1>Settings</h1>
      </div>
      {s && (
        <div className="settings" data-testid="settings">
          <section>
            <h2>Analysis</h2>
            <Toggle
              label="Analyse new photos automatically"
              hint="Finds similar photos and suggests the best one, on this computer. You can always start it from Similar."
              checked={s.autoAnalysis}
              onChange={(v) => update({ autoAnalysis: v })}
              testId="set-auto-analysis"
            />
            <Toggle
              label="Find people in photos"
              hint="Groups photos by the faces in them, in Collections. Face data stays on this computer."
              checked={s.findPeople}
              onChange={(v) => (v ? void findPeople(true) : setStopPeople(true))}
              testId="set-find-people"
            />
          </section>
          <ModelsSettings />
          <DefaultViewerSettings />
          <section>
            <h2>Privacy</h2>
            <p className="muted">
              picx sends no usage data. Your photos and everything derived from them stay on this
              computer.
            </p>
            <Toggle
              label="Save crash reports on this computer"
              hint="Kept locally so you can attach them to a bug report. Takes effect after restarting picx."
              checked={s.crashReports}
              onChange={(v) => update({ crashReports: v })}
              testId="set-crash-reports"
            />
            <button onClick={() => window.picx.openCrashFolder()}>Open crash reports folder</button>
          </section>
          <section>
            <h2>Updates</h2>
            <Toggle
              label="Check for updates automatically"
              hint="picx connects to the internet only for this, and for the list of AI models and the ones you download."
              checked={s.checkUpdates}
              onChange={(v) => update({ checkUpdates: v })}
              testId="set-check-updates"
            />
            <div className="row-actions">
              <button
                onClick={() => window.picx.checkForUpdates()}
                disabled={upd.state === 'checking' || upd.state === 'downloading'}
              >
                Check now
              </button>
              <UpdateActions s={upd} />
              <span className="muted" data-testid="update-text">
                {updateText(upd) || (info ? `picx ${info.version}` : '')}
              </span>
            </div>
          </section>
          <section>
            <h2>Storage</h2>
            <p className="muted" data-testid="cache-usage">
              Thumbnails and previews use{' '}
              {usage ? `${size(usage.bytes)} (${usage.files.toLocaleString()} files)` : '…'}. They
              are rebuilt automatically when needed.
            </p>
            <div className="row-actions">
              <button
                disabled={cleaning}
                onClick={async () => {
                  setCleaning(true)
                  const r = await window.picx.cleanCache()
                  setCleaned(r.removed ? `Freed ${size(r.freedBytes)}.` : 'Nothing to clean up.')
                  setCleaning(false)
                  refreshStorage()
                }}
              >
                {cleaning ? 'Cleaning…' : 'Clean up cache'}
              </button>
              {cleaned && (
                <span className="muted" data-testid="cleaned">
                  {cleaned}
                </span>
              )}
            </div>
          </section>
          <section>
            <h2>Library</h2>
            <p className="muted" data-testid="missing-count">
              {missing === null
                ? '…'
                : missing === 0
                  ? 'Every item in your library has its file.'
                  : `${missing.toLocaleString()} ${missing === 1 ? 'item’s file is' : 'items’ files are'} gone from disk.`}
            </p>
            <button disabled={!missing} onClick={() => setConfirmMissing(true)}>
              Remove missing items
            </button>
          </section>
          <WatermarksSettings />
          {stopPeople && (
            <Confirm
              title="Stop finding people?"
              confirmLabel="Yes, keep them"
              other={{
                label: 'No, erase',
                danger: true,
                onClick: () => void findPeople(false, true)
              }}
              onCancel={() => setStopPeople(false)}
              onConfirm={() => void findPeople(false)}
            >
              <p>
                Keep names and corrections? If not, picx erases everything it knows about faces.
                Your photos stay as they are.
              </p>
            </Confirm>
          )}
          {confirmMissing && (
            <Confirm
              title="Remove missing items?"
              confirmLabel="Remove"
              onCancel={() => setConfirmMissing(false)}
              onConfirm={async () => {
                setConfirmMissing(false)
                await window.picx.removeMissing()
                refreshStorage()
              }}
            >
              <p>Their ratings, album places and edits are forgotten. No files are touched.</p>
            </Confirm>
          )}
        </div>
      )}
    </div>
  )
}
