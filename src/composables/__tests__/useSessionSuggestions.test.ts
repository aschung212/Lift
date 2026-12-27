import { describe, it, expect, beforeEach } from 'vitest'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { useSessionSuggestions } from '../useSessionSuggestions'
import { GYM_DAY_LOG_KEY, loadGymDayLog, recordGymDay } from '../../lib/gymDayLog'
import { DAY_FILTER_KEY, loadDayFilter } from '../../lib/dayFilter'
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
  const list = shallowRef(exercises)
  const activeGymFilter = ref<string | null>(gym)
  const activeTagFilters = ref<string[]>([])
  const searchQuery = ref('')
  const today = ref(TODAY)
  const api = useSessionSuggestions({
    activeExercises: () => list.value,
    allGyms: () => ['A', 'B'],
    today,
    activeGymFilter,
    effectiveGymFilter: computed(() => activeGymFilter.value),
    filteredTags: computed(() => list.value
      .filter(e => !activeGymFilter.value || !e.gyms?.length || e.gyms.includes(activeGymFilter.value))
      .flatMap(e => e.tags ?? []).sort()),
    activeTagFilters,
    searchQuery,
    // What useExerciseFilters does.
    toggleTagFilter: (tag) => {
      searchQuery.value = ''
      activeTagFilters.value = activeTagFilters.value.includes(tag)
        ? activeTagFilters.value.filter(t => t !== tag)
        : [...activeTagFilters.value, tag]
    },
  })
  const filter = () => [activeGymFilter.value, [...activeTagFilters.value].sort()]
  return { ...api, list, filter, activeGymFilter, activeTagFilters, searchQuery, today }
}

describe('useSessionSuggestions', () => {
  beforeEach(() => localStorage.clear())

  it('opens on the predicted gym and muscle groups, likely tags first', () => {
    const s = setup({ gym: 'A', noted: 'B', exercises: LEGS_AND_CORE })
    expect(s.filter()).toEqual(['B', ['Core', 'Legs']])
    expect(s.orderedTags.value[2]).toBe('Chest')
  })

  it('leaves the gym alone when history cannot name one', () => {
    expect(setup({ gym: 'A' }).filter()).toEqual(['A', ['Legs']])
  })

  it('filters nothing without enough history, or from sample data', () => {
    expect(setup({ exercises: [ex('Squat', ['Legs'], WEEKS.slice(1))] }).filter()).toEqual([null, []])
    expect(setup({ exercises: LEGS.map(e => ({ ...e, sample: true })) }).filter()).toEqual([null, []])
  })

  it('applies once the exercises arrive', async () => {
    const s = setup({ exercises: [] })
    s.list.value = LEGS
    await nextTick()
    expect(s.filter()).toEqual([null, ['Legs']])
  })

  it('replaces a wrong guess with the group tapped, then adds as usual', () => {
    const s = setup()
    s.toggleTag('Chest')
    expect(s.filter()).toEqual([null, ['Chest']])
    s.toggleTag('Legs')
    expect(s.filter()).toEqual([null, ['Chest', 'Legs']])
  })

  it('stays off once released, also after the app is reopened that day', async () => {
    const s = setup()
    s.toggleTag('Legs')
    s.list.value = [...LEGS]
    await nextTick()
    expect(s.filter()).toEqual([null, []])
    expect(setup().filter()).toEqual([null, []])
  })

  it('restores the groups chosen by hand when the app is reopened that day', () => {
    setup().toggleTag('Chest')
    expect(setup().filter()).toEqual([null, ['Chest']])
  })

  it('drops a remembered group that no longer exists', () => {
    localStorage.setItem(DAY_FILTER_KEY, JSON.stringify({ day: TODAY, tags: ['Gone', 'Legs'] }))
    expect(setup().filter()).toEqual([null, ['Legs']])
  })

  const at = (gym: string, e: Exercise): Exercise => ({ ...e, gyms: [gym] })
  const SPLIT_ACROSS_GYMS = [
    at('B', ex('Squat', ['Legs'], WEEKS)),
    at('A', ex('Bench', ['Chest'], ['2026-02-11', '2026-02-18', '2026-02-25'])),
    at('A', ex('Curl', ['Arms'])),
  ]

  it('predicts again for the gym picked by hand', () => {
    const s = setup({ exercises: SPLIT_ACROSS_GYMS })
    expect(s.filter()).toEqual(['B', ['Legs']])
    s.pickGym('A')
    expect(s.filter()).toEqual(['A', ['Chest']])
  })

  it('takes the gym along when a guess is swapped for a group trained elsewhere', () => {
    const s = setup({ exercises: SPLIT_ACROSS_GYMS })
    expect(s.orderedTags.value).toEqual(['Legs', 'Chest', 'Arms'])
    s.toggleTag('Chest')
    expect(s.filter()).toEqual(['A', ['Chest']])
    expect(s.orderedTags.value).not.toContain('Legs')
  })

  it('shows all gyms for a group with no usual gym that the guessed gym lacks', () => {
    const s = setup({ exercises: SPLIT_ACROSS_GYMS })
    s.toggleTag('Arms')
    expect(s.filter()).toEqual([null, ['Arms']])
  })

  it('keeps groups chosen by hand when the gym changes', () => {
    const s = setup({ noted: 'B' })
    s.toggleTag('Chest')
    s.pickGym('A')
    expect(s.filter()).toEqual(['A', ['Chest']])
  })

  it('searches everything while the guess stands, and brings it back after', () => {
    const s = setup({ noted: 'B' })
    s.searchQuery.value = 'be'
    s.searchQuery.value = 'bench'
    expect(s.filter()).toEqual([null, []])
    s.searchQuery.value = ''
    expect(s.filter()).toEqual(['B', ['Legs']])
  })

  it('a tag tapped during a search wins over the guess', () => {
    const s = setup({ noted: 'B' })
    s.searchQuery.value = 'ch'
    s.toggleTag('Chest')
    expect(s.filter()).toEqual([null, ['Chest']])
  })

  it('searches within a filter chosen by hand', () => {
    const s = setup()
    s.toggleTag('Chest')
    s.searchQuery.value = 'bench'
    expect(s.filter()).toEqual([null, ['Chest']])
  })

  it('predicts afresh on a new day', async () => {
    const s = setup({ noted: 'B' })
    s.pickGym('A')
    s.toggleTag('Chest')
    s.today.value = '2026-03-09'
    await nextTick()
    expect(s.filter()).toEqual(['B', ['Legs']])
  })

  it('leaves the list alone when a workout runs past midnight', async () => {
    const s = setup()
    s.toggleTag('Chest')
    const bench = ex('Bench', ['Chest'], [TODAY])
    bench.sets[0].createdAt = new Date().toISOString()
    s.list.value = [LEGS[0], bench]
    s.today.value = '2026-03-03'
    await nextTick()
    expect(s.filter()).toEqual([null, ['Chest']])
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

describe('dayFilter', () => {
  beforeEach(() => localStorage.clear())

  it('ignores another day and corrupt storage', () => {
    for (const bad of ['{nope', '[1]', 'null', `{"day":"${TODAY}","tags":3}`, '{"day":"2026-03-01","tags":["Legs"]}']) {
      localStorage.setItem(DAY_FILTER_KEY, bad)
      expect(loadDayFilter(TODAY)).toBeNull()
    }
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
