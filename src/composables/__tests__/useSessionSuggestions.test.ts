import { describe, it, expect, beforeEach } from 'vitest'
import { computed, ref } from 'vue'
import { useSessionSuggestions } from '../useSessionSuggestions'
import { GYM_DAY_LOG_KEY, loadGymDayLog, recordGymDay } from '../../lib/gymDayLog'
import type { Exercise } from '../../stores/workout'

const TODAY = '2026-03-02'

function setup(gym: string | null = null) {
  const activeGymFilter = ref<string | null>(gym)
  const activeTagFilters = ref<string[]>([])
  const searchQuery = ref('')
  const squat = {
    id: 'squat', name: 'Squat', tags: ['Legs'],
    sets: ['2026-02-09', '2026-02-16', '2026-02-23'].map(d => ({ id: d, date: `${d}T23:59:00.000Z`, weight: 1, reps: 1, estimated1RM: 1 })),
  } as Exercise
  const api = useSessionSuggestions({
    activeExercises: () => [squat],
    allGyms: () => ['A', 'B'],
    today: ref(TODAY),
    activeGymFilter,
    effectiveGymFilter: computed(() => activeGymFilter.value),
    activeTagFilters,
    searchQuery,
  })
  return { ...api, activeGymFilter, activeTagFilters, searchQuery }
}

describe('useSessionSuggestions', () => {
  beforeEach(() => localStorage.clear())

  it('applies gym and tags together, replacing what was selected', () => {
    const s = setup('B')
    s.activeTagFilters.value = ['Push']
    s.searchQuery.value = 'bench'
    s.toggleSuggestion({ gym: 'A', tags: ['Legs', 'Core'] })
    expect([s.activeGymFilter.value, s.activeTagFilters.value, s.searchQuery.value]).toEqual(['A', ['Legs', 'Core'], ''])
    expect(s.isActive({ gym: 'A', tags: ['Legs', 'Core'] })).toBe(true)
  })

  it('leaves the gym alone when the combo names none', () => {
    const s = setup('B')
    s.toggleSuggestion({ gym: null, tags: ['Legs'] })
    expect(s.activeGymFilter.value).toBe('B')
  })

  it('clears the tags on a second tap but keeps the gym', () => {
    const s = setup()
    const combo = { gym: 'A', tags: ['Legs'] }
    s.toggleSuggestion(combo)
    s.toggleSuggestion(combo)
    expect([s.activeGymFilter.value, s.activeTagFilters.value]).toEqual(['A', []])
  })

  it('clears the gym on a second tap when the gym was all it set', () => {
    const s = setup()
    s.toggleSuggestion({ gym: 'A', tags: [] })
    s.toggleSuggestion({ gym: 'A', tags: [] })
    expect(s.activeGymFilter.value).toBeNull()
  })

  it('learns the gym from where today\'s sets are logged', () => {
    const s = setup('B')
    s.noteSetLogged('2026-02-23') // a backfill
    expect(loadGymDayLog()).toEqual({})
    s.noteSetLogged(TODAY)
    expect(loadGymDayLog()).toEqual({ [TODAY]: 'B' })
  })

  it('notes nothing while no gym is selected', () => {
    setup(null).noteSetLogged(TODAY)
    expect(localStorage.getItem(GYM_DAY_LOG_KEY)).toBeNull()
  })

  it('suggests a noted gym', () => {
    localStorage.setItem(GYM_DAY_LOG_KEY, JSON.stringify({ '2026-02-23': 'B' }))
    expect(setup().suggestions.value).toEqual([{ gym: 'B', tags: ['Legs'] }])
  })
})

describe('gymDayLog', () => {
  beforeEach(() => localStorage.clear())

  it('drops entries too old to be read', () => {
    expect(recordGymDay({ '2025-11-01': 'A', '2026-02-23': 'A' }, TODAY, 'B')).toEqual({ '2026-02-23': 'A', [TODAY]: 'B' })
  })

  it('survives corrupt storage', () => {
    for (const bad of ['{nope', '[1]', 'null']) {
      localStorage.setItem(GYM_DAY_LOG_KEY, bad)
      expect(loadGymDayLog()).toEqual({})
    }
    localStorage.setItem(GYM_DAY_LOG_KEY, JSON.stringify({ a: 1, b: 'B' }))
    expect(loadGymDayLog()).toEqual({ b: 'B' })
  })
})
