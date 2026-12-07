import type { PhoneKind } from '@shared/types'

/**
 * The phone helper protocol: newline-delimited JSON over the helper's stdio, the same framing as the engine
 * (`RpcClient`). The helper is a thin device API; every policy decision is made in main.
 *
 * helper → main events:
 *   {"event":"device","key":"<serial>","name":"Truc’s iPhone","kind":"iphone"|"android","state":"locked"|"untrusted"|"ready"|"gone"}
 *   {"event":"catalog","key":"<serial>","files":[{"folder":"202611_a","name":"IMG_8756.JPG","size":289008,"captured":1762480070000}]}
 * main → helper calls ({"id":n,"method":…,"params":…} → {"id":n,"result":…} | {"id":n,"error":"…"}):
 *   download {key, folder, name, dest}  → {size}          writes exactly `dest`
 *   delete   {key, files:[{folder,name}]} → {deleted:n, failed:[{folder,name,error}]}
 */
export type DeviceState = 'locked' | 'untrusted' | 'ready' | 'gone'

export interface DeviceEvent {
  event: 'device'
  key: string
  name: string
  /** Absent: iphone. An Android phone lists itself as a plain PTP camera. */
  kind?: PhoneKind
  state: DeviceState
}

export interface CatalogFile {
  folder: string
  name: string
  size: number
  /** Capture time, ms since epoch. */
  captured: number
}

export interface CatalogEvent {
  event: 'catalog'
  key: string
  files: CatalogFile[]
}

export interface DeleteResult {
  deleted: number
  failed: { folder: string; name: string; error: string }[]
}
