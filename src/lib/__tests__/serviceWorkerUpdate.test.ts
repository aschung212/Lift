/// <reference types="node" />
/**
 * An app update waits for the next launch (#1562).
 *
 * vite-plugin-pwa can override the workbox options it is given: with
 * `registerType: 'autoUpdate'` it turns `skipWaiting` on whatever the config
 * says. So the REAL plugin generates the worker from the evaluated config, and
 * the assertions read that file.
 */
import { describe, it, expect, vi } from 'vitest'
import { resolveConfig } from 'vite'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type { VitePWAOptions } from 'vite-plugin-pwa'

const recorded = vi.hoisted(() => ({ options: undefined as Partial<VitePWAOptions> | undefined }))

vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (options: Partial<VitePWAOptions>) => {
    recorded.options = options
    return []
  },
}))

/** The worker the plugin writes for these options, comments and spacing aside. */
async function generatedWorker(options: Partial<VitePWAOptions>): Promise<string> {
  const { VitePWA } = await vi.importActual<typeof import('vite-plugin-pwa')>('vite-plugin-pwa')
  const outDir = mkdtempSync(join(tmpdir(), 'sw-update-'))
  try {
    // Workbox needs something to precache, and the fallback names index.html.
    writeFileSync(join(outDir, 'index.html'), '<!doctype html>')
    const config = await resolveConfig(
      {
        configFile: false,
        logLevel: 'silent',
        root: resolve(__dirname, '../../..'),
        build: { outDir },
        plugins: [VitePWA(options)],
      },
      'build',
    )
    await config.plugins.find(p => p.name === 'vite-plugin-pwa')?.api.generateSW()
    return readFileSync(join(outDir, 'sw.js'), 'utf-8')
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

/** Whether the worker takes over by itself, rather than only when a page asks it to. */
function takesOverAtOnce(worker: string): boolean {
  const unprompted = worker.replace(/addEventListener\(\s*["']message["'][\s\S]*?skipWaiting\(\)/g, '')
  return unprompted.includes('skipWaiting()')
}

describe('service worker updates (#1562)', () => {
  it('leaves a new version waiting while the app is open', async () => {
    vi.stubEnv('SENTRY_AUTH_TOKEN', '')
    // @ts-expect-error vite.config.js is untyped JavaScript
    await import('../../../vite.config.js')
    vi.unstubAllEnvs()
    const options = recorded.options
    if (!options) throw new Error('vite.config.js never called VitePWA')

    const worker = await generatedWorker(options)
    expect(worker).toContain('precacheAndRoute')
    expect(takesOverAtOnce(worker)).toBe(false)
    // Proves the check above can fail: this is the setting that forced it on.
    expect(takesOverAtOnce(await generatedWorker({ ...options, registerType: 'autoUpdate' }))).toBe(true)
  }, 60_000)
})
