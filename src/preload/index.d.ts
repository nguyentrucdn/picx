import type { PicxApi } from '../shared/api'

declare global {
  interface Window {
    picx: PicxApi
  }
}
