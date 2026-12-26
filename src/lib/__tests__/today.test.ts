import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { computed } from 'vue'
import { refreshToday, setupDayRollover, useToday } from '../today'
import { todayISO } from '../dates'

describe('useToday', () => {
  let stop: (() => void) | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 5, 10, 21, 0, 0))
    refreshToday()
  })

  afterEach(() => {
    stop?.()
    stop = null
    vi.useRealTimers()
    refreshToday()
  })

  it('invalidates a computed when the app is resumed on a later day', () => {
    stop = setupDayRollover()
    const today = useToday()
    const reactiveDay = computed(() => today.value)
    // What the app used to do: the clock is not a dependency, so this caches.
    const plainDay = computed(() => todayISO())
    expect(reactiveDay.value).toBe('2026-06-10')
    expect(plainDay.value).toBe('2026-06-10')

    // Backgrounded overnight: the clock moves, no timer runs.
    vi.setSystemTime(new Date(2026, 5, 11, 7, 0, 0))
    window.dispatchEvent(new Event('focus'))

    expect(reactiveDay.value).toBe('2026-06-11')
    expect(plainDay.value).toBe('2026-06-10')
  })

  it('rolls over at local midnight, night after night, while on screen', () => {
    stop = setupDayRollover()
    const today = useToday()
    vi.advanceTimersByTime(3 * 3600_000 - 1000)
    expect(today.value).toBe('2026-06-10')
    vi.advanceTimersByTime(5000)
    expect(today.value).toBe('2026-06-11')
    vi.advanceTimersByTime(24 * 3600_000)
    expect(today.value).toBe('2026-06-12')
  })

  it('stops listening and clears its timer on teardown', () => {
    setupDayRollover()()
    const today = useToday()
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(new Date(2026, 5, 11, 7, 0, 0))
    window.dispatchEvent(new Event('focus'))
    expect(today.value).toBe('2026-06-10')
  })

  it('answers the current day to a consumer that mounts later', () => {
    vi.setSystemTime(new Date(2026, 5, 12, 7, 0, 0))
    expect(useToday().value).toBe('2026-06-12')
  })
})
