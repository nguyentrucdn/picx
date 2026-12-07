import { spawn } from 'child_process'
import { describe, expect, test } from 'vitest'
import { RpcClient } from '../../src/main/engine/rpc'

describe('RpcClient', () => {
  test('writing to an engine that closed its input rejects the call instead of crashing the app', async () => {
    const proc = spawn(process.execPath, ['-e', 'process.stdin.destroy(); setTimeout(() => {}, 1500)'], {
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const client = new RpcClient(proc)
    await new Promise((r) => setTimeout(r, 300))
    const uncaught: Error[] = []
    const onUncaught = (e: Error): void => void uncaught.push(e)
    process.on('uncaughtException', onUncaught)
    try {
      const big = 'x'.repeat(1 << 20) // large enough to hit the closed pipe
      await expect(client.call('status', { pad: big })).rejects.toThrow()
      await new Promise((r) => setTimeout(r, 300))
      expect(uncaught).toEqual([])
    } finally {
      process.off('uncaughtException', onUncaught)
      proc.kill()
    }
  })
})
