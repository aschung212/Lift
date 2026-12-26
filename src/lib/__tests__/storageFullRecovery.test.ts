/**
 * What survives a launch after localStorage filled up (#1656).
 *
 * localStorage refuses the write and keeps the older payload, so the IndexedDB
 * backup is the only current copy. The next launch used to see a value in
 * localStorage and copy it over that backup. These drive the real persistence
 * modules against `fake-indexeddb` and a localStorage with a size limit; a
 * mocked backup cannot show which copy won.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'

vi.mock('../crossTabSync', () => ({ broadcastStoreUpdate: vi.fn() }))
vi.mock('../logger', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const KEY = 'workout-exercises'
const SAVED = JSON.stringify(['bench'])
const LATEST = JSON.stringify(['bench', 'squat'])

/** localStorage contents, which outlive a relaunch, and how much fits. */
let disk: Map<string, string>
let capacity: number

let persistence: typeof import('../storePersistence')
let durable: typeof import('../durableStorage')

/** A new page: storage survives, everything held in memory is gone. */
async function relaunch(): Promise<void> {
  durable?.closeDB()
  vi.resetModules()
  persistence = await import('../storePersistence')
  durable = await import('../durableStorage')
}

function save(payload: string): void {
  persistence.persistStoreData('workout', KEY, payload)
}

function load(): string[] {
  return persistence.loadStoreData<string[]>('workout', KEY, () => [], Array.isArray)
}

async function expectBackup(payload: string): Promise<void> {
  await vi.waitFor(async () => expect(await durable.restoreFromIDB(KEY)).toBe(payload))
}

beforeEach(async () => {
  disk = new Map()
  capacity = Infinity
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > capacity) throw new DOMException('full', 'QuotaExceededError')
      disk.set(key, value)
    },
    removeItem: (key: string) => { disk.delete(key) },
  })
  await relaunch()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Save once normally, fill the storage, then save something newer. */
async function saveIntoFullStorage(): Promise<void> {
  save(SAVED)
  capacity = SAVED.length
  save(LATEST)
  await expectBackup(LATEST)
  expect(disk.get(KEY)).toBe(SAVED)
}

describe('launching after localStorage filled up', () => {
  it('restores the newer backup once there is room', async () => {
    await saveIntoFullStorage()
    capacity = Infinity
    await relaunch()

    expect(await persistence.recoverStoreData(KEY)).toBe('restored')
    expect(load()).toEqual(['bench', 'squat'])
    expect(disk.get(KEY)).toBe(LATEST)
  })

  it('serves the newer backup from memory while there is still no room, launch after launch', async () => {
    await saveIntoFullStorage()

    for (let launch = 0; launch < 2; launch++) {
      await relaunch()
      expect(load()).toEqual(['bench'])
      expect(await persistence.recoverStoreData(KEY)).toBe('held')
      expect(load()).toEqual(['bench', 'squat'])
      await expectBackup(LATEST)
    }
  })

  it('does not throw when localStorage was cleared and the backup does not fit', async () => {
    save(LATEST)
    await expectBackup(LATEST)
    disk.clear()
    capacity = SAVED.length
    await relaunch()

    expect(await persistence.recoverStoreData(KEY)).toBe('held')
    expect(load()).toEqual(['bench', 'squat'])
  })

  it('goes back to trusting localStorage after a save that fits', async () => {
    await saveIntoFullStorage()
    save('[]')
    expect(load()).toEqual([])
    await expectBackup('[]')
    await relaunch()

    expect(await persistence.recoverStoreData(KEY)).toBe('unchanged')
    expect(load()).toEqual([])
  })

  it('does not bring back data wiped while the backup was being read', async () => {
    await saveIntoFullStorage()
    await relaunch()

    const recovering = persistence.recoverStoreData(KEY)
    // What a store's $reset writes when another account's data is discarded.
    save('[]')

    expect(await recovering).toBe('unchanged')
    expect(load()).toEqual([])
    await expectBackup('[]')
  })
})

describe('within the session where the write was refused', () => {
  it('reloading a store reads the newer payload, not the older localStorage one', async () => {
    await saveIntoFullStorage()
    expect(load()).toEqual(['bench', 'squat'])
  })

  it('recording a deletion does not throw', async () => {
    capacity = 0
    const { addTombstone, isTombstoned } = await import('../tombstones')
    expect(() => addTombstone('sets', 'set-1')).not.toThrow()
    expect(isTombstoned('sets', 'set-1')).toBe(true)
  })
})

describe('telling the user localStorage is full', () => {
  it('lasts until every refused payload has been saved', async () => {
    expect(persistence.isStorageFull.value).toBe(false)
    await saveIntoFullStorage()
    persistence.persistStoreData('bodyweight', 'bodyweight-entries', LATEST)
    expect(persistence.isStorageFull.value).toBe(true)

    capacity = Infinity
    save(LATEST)
    expect(persistence.isStorageFull.value).toBe(true)
    persistence.persistStoreData('bodyweight', 'bodyweight-entries', LATEST)
    expect(persistence.isStorageFull.value).toBe(false)
  })

  it('is said again after a relaunch that still has no room', async () => {
    await saveIntoFullStorage()
    await relaunch()
    expect(persistence.isStorageFull.value).toBe(false)
    expect(await persistence.recoverStoreData(KEY)).toBe('held')
    expect(persistence.isStorageFull.value).toBe(true)
  })
})
