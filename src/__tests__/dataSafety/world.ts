/**
 * Whole devices for the data-safety drills (docs/evals.md).
 *
 * A drill needs two phones, two tabs of one browser, or an app that is closed
 * and opened again, each running the real stores, sync queue, sign-in and
 * IndexedDB code. So a `Device` owns a localStorage, an IndexedDB and a tab
 * channel, and every `launch()` on it loads the app's modules afresh, as a page
 * load does. All devices talk to one in-memory server.
 *
 * Only one tab runs at a time. Its globals are swapped in by `use()`, and every
 * step waits for the tab to go quiet, so a tab never works on another's storage.
 */
import { vi } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { IDBFactory } from 'fake-indexeddb'
import type { FakeSupabase } from '../fakeSupabase'
import type { CrossTabMessage, StoreKey } from '../../lib/crossTabSync'

interface FakeSession { user: { id: string; email: string } }
type AuthListener = (event: string, session: FakeSession | null) => void
type ChannelListener = (event: { data: CrossTabMessage }) => void

/** The tab whose globals are in place. The fake sign-in service answers for it. */
let current: Tab | null = null

const realSetImmediate = setImmediate
const breathe = () => new Promise<void>(resolve => { realSetImmediate(resolve) })

/** The app's clock and the server's. Every step moves it, so no two writes tie. */
export function passTime(ms = 60_000): void {
  vi.setSystemTime(Date.now() + ms)
}

/** `supabase.auth` for whichever tab is running. */
export const fakeAuth = {
  getSession: async () => ({ data: { session: current?.device.session ?? null }, error: null }),
  onAuthStateChange(listener: AuthListener) {
    const tab = current!
    tab.authListeners.push(listener)
    return { data: { subscription: { unsubscribe: () => { tab.authListeners = [] } } } }
  },
  signOut: async () => {
    current!.endSession()
    return { error: null }
  },
  startAutoRefresh: async () => {},
  stopAutoRefresh: async () => {},
}

async function loadApp() {
  const [workout, bodyweight, preferences, progression, queue, auth, recovery, crossTab, tombstones, persistence, csv, exporter] = await Promise.all([
    import('../../stores/workout'),
    import('../../stores/bodyweight'),
    import('../../stores/preferences'),
    import('../../stores/progression'),
    import('../../lib/syncQueue'),
    import('../../composables/useAuth'),
    import('../../composables/useSyncRecovery'),
    import('../../lib/crossTabSync'),
    import('../../lib/tombstones'),
    import('../../lib/storePersistence'),
    import('../../lib/csvImport'),
    import('../../lib/dataExport'),
  ])
  return { workout, bodyweight, preferences, progression, queue, auth, recovery, crossTab, tombstones, persistence, csv, exporter }
}

export class Device {
  session: FakeSession | null = null
  /** When true, localStorage refuses every write, as a full one does. */
  storageFull = false
  readonly idb = new IDBFactory()
  readonly local = new Map<string, string>()
  readonly channel = new Set<{ tab: Tab; listener: ChannelListener }>()

  constructor(readonly server: FakeSupabase) {}

  readonly storage = {
    getItem: (key: string) => this.local.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (this.storageFull) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      this.local.set(key, String(value))
    },
    removeItem: (key: string) => { this.local.delete(key) },
    clear: () => { this.local.clear() },
  }

  /** Open the app in a new tab. */
  async launch(): Promise<Tab> {
    passTime()
    const tab = new Tab(this)
    vi.resetModules()
    tab.use()
    tab.app = await loadApp()
    for (const [store, key] of Object.entries(STORAGE_KEYS)) {
      if (await tab.app.persistence.recoverStoreData(key) !== 'unchanged') tab.store(store as StoreKey)._reloadFromStorage()
    }
    // What App.vue does with a message from another tab.
    tab.app.crossTab.onCrossTabMessage(message => {
      if (message.type === 'store-update') tab.store(message.store)._reloadFromStorage()
      else if (message.type === 'writes-queued') tab.app.queue.syncQueue.yieldTo(message.writes)
    })
    tab.app.auth.useAuth().init()
    await tab.settle()
    return tab
  }
}

const STORAGE_KEYS: Record<StoreKey, string> = {
  workout: 'workout-exercises',
  bodyweight: 'bodyweight-entries',
  preferences: 'user-preferences',
  progression: 'user-progression',
}

export class Tab {
  app!: Awaited<ReturnType<typeof loadApp>>
  authListeners: AuthListener[] = []
  private readonly pinia: Pinia = createPinia()
  private closed = false

  constructor(readonly device: Device) {}

  get workout() { return this.app.workout.useWorkoutStore(this.pinia) }
  get bodyweight() { return this.app.bodyweight.useBodyweightStore(this.pinia) }
  get preferences() { return this.app.preferences.usePreferencesStore(this.pinia) }
  get progression() { return this.app.progression.useProgressionStore(this.pinia) }

  store(key: StoreKey) { return this[key] }

  use(): void {
    if (this.closed) throw new Error('this tab was closed')
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    current = this
    const { device } = this
    vi.stubGlobal('localStorage', device.storage)
    vi.stubGlobal('indexedDB', device.idb)
    vi.stubGlobal('BroadcastChannel', class {
      private listener: ChannelListener | null = null
      addEventListener(_type: string, listener: ChannelListener) {
        this.listener = listener
        device.channel.add({ tab: current!, listener })
      }
      removeEventListener() { this.close() }
      close() {
        for (const entry of device.channel) if (entry.listener === this.listener) device.channel.delete(entry)
      }
      postMessage(data: CrossTabMessage) {
        const from = current
        for (const { tab, listener } of [...device.channel]) {
          if (tab === from) continue
          tab.use()
          listener({ data })
        }
        from?.use()
      }
    })
    setActivePinia(this.pinia)
  }

  /** Let everything the tab has started finish, sending whatever is queued. */
  async settle(): Promise<void> {
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < 25; i++) await breathe()
      await this.app.queue.syncQueue.flush()
    }
    for (let i = 0; i < 25; i++) await breathe()
  }

  /** Do something in this tab, then let it finish. */
  async do<T>(action: (tab: Tab) => T | Promise<T>): Promise<T> {
    passTime()
    this.use()
    const result = await action(this)
    await this.settle()
    return result
  }

  /** The connection is back, or the app came to the front: send, then read. */
  async sync(): Promise<void> {
    await this.do(() => this.app.recovery.refetchAllStores('manual'))
  }

  async signIn(userId: string): Promise<void> {
    this.device.session = { user: { id: userId, email: '' } }
    await this.do(() => this.emit('SIGNED_IN'))
  }

  /** The server refused to renew the session, so auth-js dropped it by itself. */
  async sessionRefused(): Promise<void> {
    await this.do(() => this.endSession())
  }

  endSession(): void {
    this.device.session = null
    this.emit('SIGNED_OUT')
  }

  private emit(event: string): void {
    for (const listener of this.authListeners) listener(event, this.device.session)
  }

  /** The tab is gone: nothing in memory survives, and nothing more is sent. */
  close(): void {
    this.closed = true
    for (const entry of this.device.channel) if (entry.tab === this) this.device.channel.delete(entry)
    // Clearing the timers also resets the clock, so put it back.
    const now = Date.now()
    vi.clearAllTimers()
    vi.setSystemTime(now)
    if (current === this) current = null
  }

  /** Log one set by exercise name, creating the exercise the first time. */
  async log(name: string, weight: number, reps: number, day?: string): Promise<string> {
    return this.do(() => this.workout.logSet(this.workout.addExercise(name)!, weight, reps, day)!)
  }

  exercise(name: string) {
    this.use()
    const found = this.workout.exercises.find(e => e.name === name)
    if (!found) throw new Error(`no exercise called ${name} on this device`)
    return found
  }

  /** What this device shows, one line per set. */
  shows(): string[] {
    this.use()
    return this.workout.exercises.flatMap(e => e.sets.map(s => `${e.name} ${s.weight}x${s.reps}`)).sort()
  }
}

/** What the account holds, one line per live set. A set under a deleted exercise counts as lost. */
export function accountHolds(server: FakeSupabase): string[] {
  const names = new Map(server.tables.exercises.filter(e => !e.deleted_at).map(e => [e.id, e.name]))
  return server.tables.sets
    .filter(s => !s.deleted_at)
    .map(s => `${names.get(s.exercise_id as string) ?? 'LOST'} ${s.weight}x${s.reps}`)
    .sort()
}
