/// <reference types="node" />
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

/** The options `vite.config.js` really hands the PWA plugin. */
const captured = vi.hoisted(() => ({ options: null as { workbox: { runtimeCaching?: unknown[] } } | null }))
vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (options: typeof captured.options) => { captured.options = options; return null },
}))

const viteConfig = readFileSync(resolve(__dirname, '../../../vite.config.js'), 'utf-8')

describe('Workbox configuration', () => {
  // This file used to require a cache per table. Each one could answer a sync
  // with old rows as if they were the server's current ones (#1524).
  it('never answers a database read from a cache', async () => {
    await import('../../../vite.config.js')
    expect(captured.options).not.toBeNull()
    expect(captured.options?.workbox.runtimeCaching ?? []).toEqual([])
  })

  describe('rest-timer notification action handler (LIFT-751)', () => {
    it('injects the custom notificationclick handler into the generated SW', () => {
      // Without this importScripts entry, the notification action buttons render
      // but clicking them does nothing (generateSW has no notification handling).
      expect(viteConfig).toMatch(/importScripts:\s*\[[^\]]*'sw-notification-handler\.js'/)
    })

    it('ships the handler script that routes the rest-again action', () => {
      const handler = readFileSync(
        resolve(__dirname, '../../../public/sw-notification-handler.js'),
        'utf-8',
      )
      expect(handler).toContain('notificationclick')
      expect(handler).toContain('rest-again')
      expect(handler).toContain('lift-rest-timer')
    })
  })
})
