import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const prefs = { experience: { sounds: true } }
vi.mock('../../stores/preferences', () => ({ usePreferencesStore: () => prefs }))

/** Records what was scheduled; models the state machine iOS actually exposes. */
class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  static initialState = 'running'
  state = FakeAudioContext.initialState
  currentTime = 2
  destination = {}
  started: { freq: number; at: number }[] = []
  resume = vi.fn(async () => { this.state = 'running' })
  suspend = vi.fn(async () => { this.state = 'suspended' })
  constructor() { FakeAudioContext.instances.push(this) }
  createOscillator() {
    const osc = {
      type: '', frequency: { value: 0 }, connect: vi.fn(), stop: vi.fn(),
      start: (at: number) => { this.started.push({ freq: osc.frequency.value, at }) },
    }
    return osc
  }
  createGain() {
    return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }
  }
}

async function load() {
  vi.resetModules()
  return import('../useSound')
}

describe('useSound', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    prefs.experience.sounds = true
    FakeAudioContext.instances = []
    FakeAudioContext.initialState = 'running'
    vi.stubGlobal('AudioContext', FakeAudioContext)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each(['save', 'success', 'pr'] as const)('schedules every note of %s, relative to now', async (name) => {
    const { useSound, SOUNDS } = await load()
    useSound().playSound(name)
    expect(FakeAudioContext.instances[0].started).toEqual(
      SOUNDS[name].map(n => ({ freq: n.freq, at: 2 + n.at })),
    )
  })

  it('creates no audio context while sounds are switched off', async () => {
    prefs.experience.sounds = false
    const { useSound } = await load()
    useSound().playSound('pr')
    expect(FakeAudioContext.instances).toHaveLength(0)
  })

  it.each(['suspended', 'interrupted'])('resumes a context that is %s', async (state) => {
    FakeAudioContext.initialState = state
    const { useSound } = await load()
    useSound().playSound('save')
    expect(FakeAudioContext.instances[0].resume).toHaveBeenCalledOnce()
  })

  it('reuses one context and parks it once idle, not between back-to-back saves', async () => {
    const { useSound } = await load()
    useSound().playSound('save')
    vi.advanceTimersByTime(1000)
    useSound().playSound('save')
    vi.advanceTimersByTime(1000)
    expect(FakeAudioContext.instances).toHaveLength(1)
    const ctx = FakeAudioContext.instances[0]
    expect(ctx.suspend).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(ctx.suspend).toHaveBeenCalledOnce()
  })

  it('never throws into the save when audio is missing or refused', async () => {
    const { useSound } = await load()
    vi.stubGlobal('AudioContext', undefined)
    expect(() => useSound().playSound('save')).not.toThrow()
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('no device') } })
    expect(() => useSound().playSound('save')).not.toThrow()
  })
})
