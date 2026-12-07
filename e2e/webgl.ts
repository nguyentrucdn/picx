import { test, type Page } from '@playwright/test'

/**
 * The editor draws with WebGL2. GitHub's Intel Mac runners have no GPU that Chromium will use, and Electron on macOS
 * has no software WebGL fallback, so CI sets PICX_E2E_NO_GPU=1 there and these tests are skipped on that machine
 * only. Anywhere else a missing WebGL2 is a real failure.
 */
export async function skipWithoutWebGL(page: Page): Promise<void> {
  const ok = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
  test.skip(!ok && process.env.PICX_E2E_NO_GPU === '1', 'no WebGL2 on this CI machine (GitHub Intel Mac)')
}
