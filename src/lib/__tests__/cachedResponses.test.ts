/**
 * Signing out or deleting the account leaves none of the account's API
 * responses in Cache Storage (#1525). Nothing covered this layer: happy-dom has
 * no `caches`, so every sign-out test ran as if the service worker kept nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { ACCOUNT_CACHE_PREFIX, clearCachedResponses } from '../cachedResponses'

const SHELL = 'workbox-precache-v2-https://example.test/'
let stored: Set<string>

beforeEach(() => {
  stored = new Set(['supabase-sets', 'supabase-api', SHELL])
  vi.stubGlobal('caches', {
    keys: async () => [...stored],
    delete: async (name: string) => stored.delete(name),
  })
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('cached API responses', () => {
  it('go on sign-out, and the app shell stays', async () => {
    const { useAuth } = await import('../../composables/useAuth')
    const auth = useAuth()
    await auth.devSignIn()
    await auth.signOut()
    await vi.waitFor(() => expect([...stored]).toEqual([SHELL]))
  })

  it('are gone by the time deleting the account reports done', async () => {
    const { useAuth } = await import('../../composables/useAuth')
    const auth = useAuth()
    auth.continueAsGuest()
    await auth.deleteAccount()
    expect([...stored]).toEqual([SHELL])
  })

  it('never block a sign-out when they cannot be cleared', async () => {
    vi.stubGlobal('caches', { keys: () => Promise.reject(new Error('unavailable')) })
    await expect(clearCachedResponses()).resolves.toBeUndefined()
    vi.stubGlobal('caches', undefined)
    await expect(clearCachedResponses()).resolves.toBeUndefined()
  })

  it('are all in caches the prefix matches', () => {
    const config = readFileSync(resolve(__dirname, '../../../vite.config.js'), 'utf-8')
    const names = [...config.matchAll(/cacheName:\s*'([^']+)'/g)].map(m => m[1])
    expect(names.length).toBeGreaterThan(0)
    expect(names.filter(name => !name.startsWith(ACCOUNT_CACHE_PREFIX))).toEqual([])
  })
})
