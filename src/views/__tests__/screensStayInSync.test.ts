/**
 * Screens against the REAL stores: does what is on screen follow the data?
 *
 * The component suites mock the workout store, and the composable suites hand
 * over a fresh `ref`, so neither could see that a value derived from the real
 * store froze after its first render. Every test here mounts first and changes
 * the data (or the clock) after, which is the order that goes wrong.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { mockAnalytics } from '../../__tests__/helpers'
import { currentExerciseId, useWorkoutStore } from '../../stores/workout'
import { usePreferencesStore } from '../../stores/preferences'
import { useBodyweightStore } from '../../stores/bodyweight'
import { useCalendarData } from '../../composables/useCalendarData'
import { useTagRecovery } from '../../composables/useTagRecovery'
import { useTagVolume } from '../../composables/useTagVolume'
import { useTagVolumeTrend } from '../../composables/useTagVolumeTrend'
import { buildWarmupSetIds } from '../../lib/classifyWarmupSets'
import { isExerciseEstablished } from '../../lib/prHistory'
import { refreshToday } from '../../lib/today'
import CalendarView from '../CalendarView.vue'
import ExerciseDetailModal from '../ExerciseDetailModal.vue'
import WorkoutTracker from '../WorkoutTracker.vue'
import GoalSettings from '../settings/GoalSettings.vue'
import ExerciseGraph from '../../components/ExerciseGraph.vue'
import ExercisePickerModal from '../../components/ExercisePickerModal.vue'

vi.mock('../../composables/useAnalytics', () => mockAnalytics())
vi.mock('../../lib/syncQueue', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/syncQueue')>(),
  syncQueue: { enqueue: vi.fn(), enqueueDelete: vi.fn() },
}))

enableAutoUnmount(afterEach)

const NOON = new Date(2026, 5, 17, 12) // Wed 17 June 2026, local
const TODAY = '2026-06-17'
const global = { stubs: { Teleport: true, Transition: false } }
const isLocked = () => document.documentElement.classList.contains('modal-open')

function setClock(d: Date) {
  vi.setSystemTime(d)
  refreshToday()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  setClock(NOON)
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.useRealTimers()
  refreshToday()
})

describe('the workout store publishes new identities', () => {
  it('wakes a computed built on a pass-through computed', () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', ['Chest'])!
    const scope = effectScope()
    scope.run(() => {
      const all = computed(() => store.exercises)
      const one = computed(() => all.value.find(e => e.id === id))
      const sets = computed(() => one.value!.sets)
      const count = computed(() => sets.value.length)
      const name = computed(() => one.value!.name)
      expect([count.value, name.value]).toEqual([0, 'Bench Press'])

      store.logSet(id, 135, 5, TODAY)
      store.renameExercise(id, 'Paused Bench')
      expect([count.value, name.value]).toEqual([1, 'Paused Bench'])
    })
    scope.stop()
  })

  it('publishes a bulk import once, not once per set', () => {
    const store = useWorkoutStore()
    const seen = new Set<unknown>()
    const scope = effectScope()
    scope.run(() => {
      const probe = computed(() => { seen.add(store.exercises); return store.exercises.length })
      void probe.value
      store.importHistory([{ name: 'Squat', tags: [], sets: [
        { date: '2026-06-01', weight: 200, reps: 5 },
        { date: '2026-06-02', weight: 205, reps: 5 },
      ] }])
      expect(probe.value).toBe(1)
    })
    scope.stop()
    expect(store.exercises[0].sets).toHaveLength(2)
    expect(seen.size).toBe(2)
  })
})

describe('Calendar tab', () => {
  it('shows a set logged, and a rename made, while it is already mounted', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', ['Chest'])!
    store.logSet(id, 95, 5, '2026-06-10')
    const wrapper = mount(CalendarView, { global })
    const today = () => wrapper.find('.calCellToday').html()
    await wrapper.find('.calCellToday').trigger('click')
    expect(wrapper.text()).not.toContain('Bench Press')
    const before = today()

    store.logSet(id, 135, 5, TODAY)
    await nextTick()
    expect(wrapper.text()).toContain('Bench Press')
    expect(today()).not.toBe(before)

    store.renameExercise(id, 'Paused Bench')
    await nextTick()
    expect(wrapper.text()).toContain('Paused Bench')
  })

  function calendarData() {
    const store = useWorkoutStore()
    return useCalendarData({
      exercises: computed(() => store.exercises),
      selectedDay: ref(TODAY),
      prBaselineDate: ref(null),
      getExercisePR: store.getExercisePR,
      displayWeight: v => v,
    })
  }

  it('keeps its training map, day summary and recovery card live', () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', ['Chest'])!
    const scope = effectScope()
    scope.run(() => {
      const { trainingMap, daySummary } = calendarData()
      const { recovery } = useTagRecovery(computed(() => store.exercises), ref({}), ref([]))
      expect([trainingMap.value, daySummary.value, recovery.value]).toEqual([{}, null, []])

      store.logSet(id, 135, 5, TODAY)
      expect(trainingMap.value[TODAY]).toEqual(['Bench Press'])
      expect(daySummary.value?.sets).toBe(1)
      expect(recovery.value.map(r => r.tag)).toEqual(['Chest'])

      store.renameExercise(id, 'Paused Bench')
      expect(trainingMap.value[TODAY]).toEqual(['Paused Bench'])
    })
    scope.stop()
  })

  it('counts recovery days on past midnight', () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', ['Chest'])!
    store.logSet(id, 135, 5, TODAY)
    const scope = effectScope()
    scope.run(() => {
      const { recovery } = useTagRecovery(computed(() => store.exercises), ref({}), ref([]))
      expect(recovery.value[0].daysSince).toBe(0)
      setClock(new Date(2026, 5, 19, 8))
      expect(recovery.value[0].daysSince).toBe(2)
    })
    scope.stop()
  })

  it('closes its log sheet when the exercise is deleted elsewhere', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    store.logSet(id, 135, 5, '2026-06-10')
    const wrapper = mount(CalendarView, { global })
    await wrapper.find('.calCellToday').trigger('click')
    await wrapper.find('.calLogBtn').trigger('click')
    wrapper.findComponent(ExercisePickerModal).vm.$emit('select', id)
    await nextTick()
    expect(wrapper.find('#cal-modal-title').text()).toBe('Bench Press')

    store.deleteExercise(id, { sync: false })
    await nextTick()
    expect(wrapper.find('#cal-modal-title').exists()).toBe(false)
    expect(isLocked()).toBe(false)
  })
})

describe('Exercise detail sheet', () => {
  it('drops a deleted set from its list while open', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    store.logSet(id, 135, 5, '2026-06-10')
    const second = store.logSet(id, 145, 5, TODAY)!
    const wrapper = mount(ExerciseDetailModal, { props: { exerciseId: id }, global })
    expect(wrapper.findAll('.wtSetRow')).toHaveLength(2)

    store.deleteSet(id, second, { sync: false })
    await nextTick()
    expect(wrapper.findAll('.wtSetRow')).toHaveLength(1)
    expect(wrapper.findComponent(ExerciseGraph).props('exercise').sets).toHaveLength(1)
  })
})

describe('Workouts tab: a sheet whose data goes away', () => {
  it('closes the detail sheet and releases the scroll lock', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    const wrapper = mount(WorkoutTracker, { global })
    await wrapper.find('.wtExerciseRow').trigger('click')
    expect(isLocked()).toBe(true)

    store.deleteExercise(id, { sync: false })
    await nextTick()
    await nextTick()
    expect(wrapper.findComponent(ExerciseDetailModal).props('exerciseId')).toBeNull()
    expect(isLocked()).toBe(false)
  })

  it('closes the log sheet, which would otherwise save to nothing', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    const wrapper = mount(WorkoutTracker, { global })
    wrapper.findComponent(ExerciseDetailModal).vm.$emit('open-log-set', id)
    await nextTick()
    expect(wrapper.find('.logSetSheet').exists()).toBe(true)

    store.deleteExercise(id, { sync: false })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.logSetSheet').exists()).toBe(false)
    expect(isLocked()).toBe(false)
  })

  it('closes the set editor when its set is deleted, and leaves it for another set', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    const kept = store.logSet(id, 135, 5, '2026-06-10')!
    const other = store.logSet(id, 145, 5, TODAY)!
    const wrapper = mount(WorkoutTracker, { global })
    const exercise = store.exercises[0]
    wrapper.findComponent(ExerciseDetailModal).vm.$emit('edit-set', exercise, exercise.sets.find(s => s.id === kept)!)
    await nextTick()

    store.deleteSet(id, other, { sync: false })
    await nextTick()
    expect(wrapper.find('#log-modal-title').text()).toBe('Edit Set')

    store.deleteSet(id, kept, { sync: false })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.logSetSheet').exists()).toBe(false)
  })

  it('leaves the new-exercise form open when another exercise changes', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    const wrapper = mount(WorkoutTracker, { global })
    ;(wrapper.vm as unknown as { openNewExerciseModal: () => void }).openNewExerciseModal()
    await nextTick()
    store.logSet(id, 135, 5, TODAY)
    await nextTick()
    expect(wrapper.find('#log-modal-title').text()).toBe('New Exercise')
  })

  it('follows an exercise a sync merged into another row', () => {
    const list = [{ id: 'kept', name: 'Bench', tags: [], sets: [], mergedFrom: ['absorbed'] }]
    expect(currentExerciseId(list, 'kept')).toBe('kept')
    expect(currentExerciseId(list, 'absorbed')).toBe('kept')
    expect(currentExerciseId(list, 'deleted')).toBeNull()
  })

  it('keeps the search bar while a query is narrowing a list that shrank', async () => {
    const store = useWorkoutStore()
    const ids = ['Bench', 'Squat', 'Row', 'Curl', 'Dip'].map(n => store.addExercise(n, [])!)
    const wrapper = mount(WorkoutTracker, { global })
    await wrapper.find('.wtSearchInput').setValue('squat')
    store.deleteExercise(ids[4], { sync: false })
    await nextTick()
    expect(wrapper.find('.wtSearchInput').exists()).toBe(true)
    await wrapper.find('.wtSearchInput').setValue('')
    expect(wrapper.find('.wtSearchInput').exists()).toBe(false)
  })
})

describe('Weight goal', () => {
  it('saves a target that flips the direction', async () => {
    const prefs = usePreferencesStore()
    useBodyweightStore().addEntry(180, TODAY)
    prefs.setWeightGoalDirection('gain')
    prefs.setTargetForDirection(190)
    const wrapper = mount(GoalSettings)
    const input = wrapper.find<HTMLInputElement>('input[aria-label^="Target weight"]')
    input.element.value = '170'
    await input.trigger('change')

    const expected = { direction: 'lose', loseTarget: 170, gainTarget: null }
    expect(prefs.weightGoal).toMatchObject(expected)
    // What a relaunch would read back.
    expect(JSON.parse(localStorage.getItem('user-preferences')!).weightGoal).toMatchObject(expected)
  })
})

describe('Graph window', () => {
  it('moves on with the day while the chart stays open', async () => {
    const store = useWorkoutStore()
    const id = store.addExercise('Bench Press', [])!
    for (const [day, w] of [['2026-05-18', 135], ['2026-06-01', 140], ['2026-06-10', 145]] as const) {
      store.logSet(id, w, 5, day)
    }
    const wrapper = mount(ExerciseGraph, { props: { exercise: store.exercises[0] } })
    await wrapper.find('[aria-label="Show last 1 month"]').trigger('click')
    const dots = () => wrapper.findAll('circle').length
    const before = dots()
    setClock(new Date(2026, 5, 18, 8))
    await nextTick()
    expect(dots()).toBeLessThan(before)
  })
})

// A set can carry a real UTC instant instead of an end-of-day stamp. On an
// evening west of UTC its date prefix is already tomorrow, so a raw prefix put
// it on another day than the history list does (#1242).
describe('every screen files a set under the same day', () => {
  const prevTZ = process.env.TZ
  afterEach(() => {
    if (prevTZ === undefined) delete process.env.TZ
    else process.env.TZ = prevTZ
  })

  it.each([
    ['America/Los_Angeles', '2026-06-15T03:00:00.000Z', '2026-06-14'], // Sunday 8 PM
    ['Asia/Tokyo', '2026-06-14T16:00:00.000Z', '2026-06-15'], // Monday 1 AM
  ])('in %s', (tz, instant, localDay) => {
    process.env.TZ = tz
    const set = { id: 's1', date: instant, weight: 100, reps: 5, estimated1RM: 117 }
    const exercises = ref([{ id: 'e1', name: 'Bench', tags: ['Chest'], sets: [set] }])

    const { trainingMap } = useCalendarData({
      exercises, selectedDay: ref(null), prBaselineDate: ref(null), getExercisePR: () => 117, displayWeight: v => v,
    })
    expect(Object.keys(trainingMap.value)).toEqual([localDay])
    expect(useTagRecovery(exercises, ref({}), ref([])).recovery.value[0].lastTrainedDate).toBe(localDay)
    expect(useTagVolume(exercises, ref([localDay])).totalSets.value).toBe(1)
    const monday = localDay === '2026-06-14' ? '2026-06-08' : '2026-06-15'
    expect(useTagVolumeTrend(exercises).tagTrends.value.Chest[0].date).toBe(monday)
    expect(isExerciseEstablished(exercises.value[0].sets, localDay)).toBe(false)
    const warmup = { ...set, id: 'w', date: `${localDay}T23:59:00.000Z`, estimated1RM: 50 }
    expect([...buildWarmupSetIds([{ sets: [warmup, set] }])]).toEqual(['w'])
  })
})
