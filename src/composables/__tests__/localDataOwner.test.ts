/**
 * Regression #1573: data left by a session that ended without the sign-out
 * wipe was uploaded by the next account to sign in on the device.
 *
 * Signing out wipes the device. A session can also just stop existing: auth-js
 * drops the stored one before a cold start, or refuses to refresh a restored
 * one. The data stays then, on purpose, for the same person signing back in.
 * When a different, new account signed in instead, the migration of local data
 * into an empty account took it for that account's own.
 *
 * Nothing caught it because every migration test starts from data with no
 * history of who made it, and every sign-out test goes through the wipe. These
 * run the real stores and the real migration across two launches, and assert on
 * what the server ends up holding.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getLocalStorageMock } from '../../__tests__/helpers'

const localStorageMock = getLocalStorageMock()

// Needed by useTheme, which the stores import transitively.
vi.stubGlobal('matchMedia', vi.fn(() => ({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})))

const { fake, client, listener, queue } = await vi.hoisted(async () => {
  const { createFakeSupabase } = await import('../../__tests__/fakeSupabase')
  const fake = createFakeSupabase()
  const listener: { emit: (event: string, session: unknown) => void } = { emit: () => {} }
  return {
    fake,
    listener,
    client: {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
        onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
          listener.emit = cb
          return { data: { subscription: { unsubscribe: vi.fn() } } }
        }),
        startAutoRefresh: vi.fn(),
        stopAutoRefresh: vi.fn(),
      },
      // The shared fake plus the two things only the migration uses: a head
      // count, and a multi-row insert.
      from: (table: string) => {
        const builder = fake.from(table)
        const select = builder.select.bind(builder)
        return Object.assign(builder, {
          select: (cols?: string, options?: { head?: boolean }) => options?.head
            ? {
                eq: async (col: string, value: unknown) => ({
                  count: (fake.tables[table] ?? []).filter(row => row[col] === value).length,
                  error: null,
                }),
              }
            : select(cols),
          insert: async (rows: Record<string, unknown>[]) => {
            for (const row of rows) await fake.from(table).upsert(row)
            return { error: null }
          },
        })
      },
    },
    queue: {
      enqueue: vi.fn(),
      enqueueDelete: vi.fn(),
      clear: vi.fn(),
      rehydrate: vi.fn(async () => {}),
      flush: vi.fn(async () => {}),
      suspend: vi.fn(),
      hasUnsentWrites: vi.fn(async () => false),
    },
  }
})

vi.mock('../../lib/supabase', () => ({ supabase: client, isPreviewMode: { value: false } }))
vi.mock('../../lib/syncQueue', () => ({ syncQueue: queue, syncStatus: { value: 'synced' } }))
vi.mock('../../lib/durableStorage', () => ({ backupToIDB: vi.fn(), deleteAllIDB: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const FIRST = 'user-first'
const SECOND = 'user-second'

let destroyAuth: (() => void) | null = null

/** A cold start: fresh modules and Pinia, stores hydrated from localStorage, no stored session. */
async function launch() {
  destroyAuth?.()
  vi.resetModules()
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  const { useWorkoutStore } = await import('../../stores/workout')
  const { useBodyweightStore } = await import('../../stores/bodyweight')
  const { useAuth } = await import('../useAuth')
  const auth = useAuth()
  destroyAuth = auth.destroy
  auth.init()
  await settle()
  return { auth, workout: useWorkoutStore(), bodyweight: useBodyweightStore() }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20))

async function signIn(id: string): Promise<void> {
  listener.emit('SIGNED_IN', { user: { id, email: `${id}@example.com` } })
  await settle()
}

const serverNames = (userId: string) => (fake.tables.exercises ?? [])
  .filter(row => row.user_id === userId)
  .map(row => row.name)

/** `userId` signs in, trains, and the session then vanishes with no sign-out. */
async function trainThenLoseSession(userId: string): Promise<void> {
  const { workout, bodyweight } = await launch()
  await signIn(userId)
  workout.logSet(workout.addExercise('Bench Press', ['Push'])!, 185, 5)
  bodyweight.addEntry(180)
  vi.clearAllMocks()
}

describe('data left by a session that ended without a sign-out (#1573)', () => {
  beforeEach(() => {
    localStorageMock.clear()
    fake.reset()
    vi.clearAllMocks()
    // init() only wires Supabase outside DEV, which vitest runs in.
    vi.stubEnv('DEV', false)
  })

  afterEach(() => {
    destroyAuth?.()
    destroyAuth = null
    vi.unstubAllEnvs()
  })

  it('is wiped, not uploaded, when a different account signs in', async () => {
    await trainThenLoseSession(FIRST)

    const { workout, bodyweight } = await launch()
    listener.emit('SIGNED_IN', { user: { id: SECOND, email: 'second@example.com' } })
    const shownToSecond = [...workout.exercises, ...bodyweight.entries]
    await settle()

    expect(serverNames(SECOND)).toEqual([])
    expect(fake.tables.bodyweight_entries ?? []).toEqual([])
    // Gone in the same tick as the sign-in: never on the new account's screen.
    expect(shownToSecond).toEqual([])
    expect(localStorageMock.getItem('workout-exercises') ?? '').not.toContain('Bench Press')
    // Its unsent writes go with it, rather than being replayed.
    expect(queue.clear).toHaveBeenCalled()
    expect(queue.rehydrate).not.toHaveBeenCalled()
  })

  it('is kept when the same account signs back in', async () => {
    await trainThenLoseSession(FIRST)

    const { workout } = await launch()
    await signIn(FIRST)

    expect(workout.exercises.map(e => e.name)).toEqual(['Bench Press'])
    expect(workout.exercises[0].sets).toHaveLength(1)
    expect(queue.clear).not.toHaveBeenCalled()
    expect(queue.rehydrate).toHaveBeenCalled()
  })

  it('does not wipe the second account on its own next launch', async () => {
    await trainThenLoseSession(FIRST)
    await trainThenLoseSession(SECOND)

    const { workout } = await launch()
    await signIn(SECOND)

    expect(workout.exercises.map(e => e.name)).toEqual(['Bench Press'])
    expect(queue.clear).not.toHaveBeenCalled()
  })

  it('still moves a guest\'s data into the account they create', async () => {
    const { auth, workout } = await launch()
    auth.continueAsGuest()
    workout.logSet(workout.addExercise('Squat', ['Legs'])!, 225, 5)

    await signIn(FIRST)

    expect(serverNames(FIRST)).toContain('Squat')
    expect(workout.exercises.map(e => e.name)).toContain('Squat')
  })
})
