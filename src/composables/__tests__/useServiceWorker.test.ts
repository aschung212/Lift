import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'

// Mutable platform mock — flipped per test via the `setNative` helper below.
let nativeFlag = false
vi.mock('../../lib/platform', () => ({
  get isNative() { return nativeFlag },
}))

function setNative(value: boolean) {
  nativeFlag = value
}

// vitest.config.js aliases `virtual:pwa-register` to a stub. The composable holds
// module-scoped singleton state (it registers the SW exactly once), so each test
// resets the module graph and re-grabs the freshly evaluated stub spik so the
// composable and the test share the same `registerSW` spy instance.
let useServiceWorker: typeof import('../useServiceWorker').useServiceWorker
let registerSWMock: Mock

describe('useServiceWorker', () => {
  beforeEach(async () => {
    setNative(false)
    vi.resetModules()
    const pwa = await import('virtual:pwa-register')
    registerSWMock = vi.mocked(pwa.registerSW) as unknown as Mock
    registerSWMock.mockReset()
    ;({ useServiceWorker } = await import('../useServiceWorker'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does NOT register the service worker on the native Capacitor build (#532)', () => {
    setNative(true)
    const addDocListener = vi.spyOn(document, 'addEventListener')

    useServiceWorker()

    expect(registerSWMock).not.toHaveBeenCalled()
    expect(addDocListener).not.toHaveBeenCalledWith('visibilitychange', expect.anything())
  })

  it('registers the SW only once even when called from multiple components (web)', () => {
    const addDocListener = vi.spyOn(document, 'addEventListener')

    useServiceWorker()
    useServiceWorker()
    useServiceWorker()

    expect(registerSWMock).toHaveBeenCalledTimes(1)
    const visibilityCalls = addDocListener.mock.calls.filter(
      ([event]) => event === 'visibilitychange'
    )
    expect(visibilityCalls).toHaveLength(1)
  })

  it('drops the database replies older builds cached, and keeps the app shell', async () => {
    const stored = new Set(['supabase-sets', 'workbox-precache-v2'])
    vi.stubGlobal('caches', {
      keys: async () => [...stored],
      delete: async (name: string) => stored.delete(name),
    })
    useServiceWorker()
    await vi.waitFor(() => expect([...stored]).toEqual(['workbox-precache-v2']))
    vi.unstubAllGlobals()
  })

  it('checks for an update on resume and every 10 minutes, and survives being offline', async () => {
    vi.useFakeTimers()
    const update = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    useServiceWorker()
    registerSWMock.mock.calls[0][0].onRegisteredSW('/sw.js', { update })

    document.dispatchEvent(new Event('visibilitychange'))
    expect(update).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(update).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('never reacts to a new worker by reloading (#1562)', () => {
    const container = { addEventListener: vi.fn(), controller: {} }
    vi.stubGlobal('navigator', { ...navigator, serviceWorker: container })

    useServiceWorker()

    // The app must not watch for the takeover, and the plugin reloads by itself
    // unless it is handed a callback.
    expect(container.addEventListener).not.toHaveBeenCalled()
    expect(registerSWMock.mock.calls[0][0].onNeedReload).toBeTypeOf('function')
    vi.unstubAllGlobals()
  })
})
