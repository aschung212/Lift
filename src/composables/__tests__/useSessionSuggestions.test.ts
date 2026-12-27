import { describe, it, expect, beforeEach } from 'vitest'
import { computed, ref } from 'vue'
import { useSessionSuggestions } from '../useSessionSuggestions'
import { GYM_DAY_LOG_KEY, loadGymDayLog, recordGymDay } from '../../lib/gymDayLog'
import type { Exercise } from '../../stores/workout'

const TODAY = '2026-03-02'
const WEEKS = ['2026-02-09', '2026-02-16', '2026-02-23']

function ex(name: string, tags: string[], days: string[] = []): Exercise {
  return {
    id: name, name, tags,
    sets: days.map(d => ({ id: name + d, date: `${d}T23:59:00.000Z`, weight: 1, reps: 1, estimated1RM: 1 })),
  } as Exercise
}

const LEGS = [ex('Squat', ['Legs'], WEEKS), ex('Bench', ['Chest'])]
const LEGS_AND_CORE = [ex('Squat', ['Legs'], WEEKS), ex('Plank', ['Core'], WEEKS), ex('Bench', ['Chest'])]

function setup({ gym = null, exercises = LEGS, noted }: { gym?: string | null; exercises?: Exercise[]; noted?: string } = {}) {
  if (noted) localStorage.setItem(GYM_DAY_LOG_KEY, JSON.stringify(Object.fromEntries(WEEKS.map(d => [d, noted]))))
  const activeGymFilter = ref<string | null>(gym)
  const activeTagFilters = ref<string[]>([])
  const searchQuery = ref('')
  const today = ref(TODAY)
  const api = useSessionSuggestions({
    activeExercises: () => exercises,
    allGyms: () => ['A', 'B'],
    today,
    activeGymFilter,
    effectiveGymFilter: computed(() => activeGymFilter.value),
    filteredTags: computed(() => exercises.flatMap(e => e.tags ?? []).sort()),
    activeTagFilters,
    searchQuery,
  })
  return { ...api, activeGymFilter, activeTagFilters, searchQuery, today }
}

describe('useSessionSuggestions', () => {
  beforeEach(() => localStorage.clear())

  it('only moves the likely tag to the front when one tap on it is enough', () => {
    const s = setup({ gym: 'A', noted: 'A' })
    expect(s.suggestion.value).toBeNull()
    expect(s.orderedTags.value).toEqual(['Legs', 'Chest'])
  })

  it('offers a combo when the gym would change, in place of that tag', () => {
    const s = setup({ gym: 'A', noted: 'B' })
    expect(s.suggestion.value).toEqual({ gym: 'B', tags: ['Legs'] })
    expect(s.orderedTags.value).toEqual(['Chest'])

    s.applySuggestion(s.suggestion.value!)
    expect([s.activeGymFilter.value, s.activeTagFilters.value]).toEqual(['B', ['Legs']])
    expect(s.suggestion.value).toBeNull()
    expect(s.orderedTags.value).toEqual(['Legs', 'Chest'])
  })

  it('offers a combo for several muscle groups, naming no gym it would not change', () => {
    const s = setup({ gym: 'A', noted: 'A', exercises: LEGS_AND_CORE })
    expect(s.suggestion.value!.gym).toBeNull()
    expect([...s.suggestion.value!.tags].sort()).toEqual(['Core', 'Legs'])
    // Each group can still be picked alone.
    expect([...s.orderedTags.value].sort()).toEqual(['Chest', 'Core', 'Legs'])
    s.applySuggestion(s.suggestion.value!)
    expect(s.activeGymFilter.value).toBe('A')
  })

  it('steps aside while the lifter is filtering or searching', () => {
    const s = setup({ noted: 'B' })
    s.activeTagFilters.value = ['Chest']
    expect(s.suggestion.value).toBeNull()
    s.activeTagFilters.value = []
    s.searchQuery.value = 'sq'
    expect(s.suggestion.value).toBeNull()
  })

  it('never argues with a gym picked by hand, until the next day', () => {
    const s = setup({ noted: 'B' })
    s.pickGym('A')
    expect(s.activeGymFilter.value).toBe('A')
    expect(s.suggestion.value).toBeNull()
    expect(s.orderedTags.value).toContain('Legs')
    s.today.value = '2026-03-03'
    expect(s.suggestion.value).toEqual({ gym: 'B', tags: ['Legs'] })
  })

  it('learns the gym from where today\'s sets are logged', () => {
    const s = setup({ gym: 'B' })
    s.noteSetLogged('2026-02-23') // a backfill
    expect(loadGymDayLog()).toEqual({})
    s.noteSetLogged(TODAY)
    expect(loadGymDayLog()).toEqual({ [TODAY]: 'B' })
  })

  it('notes nothing while no gym is selected', () => {
    setup().noteSetLogged(TODAY)
    expect(localStorage.getItem(GYM_DAY_LOG_KEY)).toBeNull()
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
