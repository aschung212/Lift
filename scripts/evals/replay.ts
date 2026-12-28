/**
 * Replays a training history through the app's own suggestion code. Before each
 * past set it asks what Save would have offered, knowing only what came earlier,
 * and compares that with the set that was logged.
 *
 * It mounts the real store and composables on purpose: a copy of their rules
 * would keep passing after the app changed. Runs under vitest (see
 * `vitest.evals.config.js`), which supplies the DOM and the fake clock.
 */
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, nextTick } from 'vue'
import { vi } from 'vitest'
import { useNextSet } from '../../src/composables/useNextSet'
import { usePlateStack } from '../../src/composables/usePlateStack'
import { useSetDraft } from '../../src/composables/useSetDraft'
import { useUsualLadder } from '../../src/composables/useUsualLadder'
import { daysBetweenISO, setDayKey } from '../../src/lib/dates'
import { isSameSet, isSameWeight } from '../../src/lib/nextSet'
import { readSessions, suggestSessions } from '../../src/lib/sessionSuggestion'
import { useWorkoutStore, type Exercise, type WorkoutSet } from '../../src/stores/workout'

export type Outcome =
  /** Save offered exactly this set. */
  | 'oneTap'
  /** The weight was right, the reps were not. */
  | 'repsOff'
  | 'weightOff'
  /** The go-heavier card was up, which holds the one-tap save back. */
  | 'nudge'
  /** Nothing to go on, such as the first time an exercise is trained. */
  | 'noOffer'

export interface ReplayedSet {
  day: string
  exercise: string
  /** 0 for the first set of the exercise that day. */
  position: number
  outcome: Outcome
  offered: { weight: number; reps: number } | null
  logged: { weight: number; reps: number }
}

export interface ReplayedSession {
  day: string
  /** The first guess named the muscle groups that were trained. */
  right: boolean
  guessed: string[] | null
  trained: string[]
}

export interface Replay {
  sets: ReplayedSet[]
  sessions: ReplayedSession[]
}

const byDay = (sets: readonly WorkoutSet[]): Map<string, WorkoutSet[]> => {
  const days = new Map<string, WorkoutSet[]>()
  for (const set of sets) {
    const day = setDayKey(set.date)
    days.set(day, [...(days.get(day) ?? []), set])
  }
  return days
}

export async function replay(history: readonly Exercise[]): Promise<Replay> {
  const real = history.filter(ex => !ex.sample)
  const setsByExercise = real.map(ex => ({ ex, days: byDay(ex.sets) }))
  const days = [...new Set(setsByExercise.flatMap(({ days }) => [...days.keys()]))].sort()

  setActivePinia(createPinia())
  localStorage.clear()
  const store = useWorkoutStore()
  const result: Replay = { sets: [], sessions: [] }

  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const day of days) {
      vi.setSystemTime(new Date(`${day}T12:00:00`))
      result.sessions.push(...replaySession(real, day))
      for (const { ex, days: exDays } of setsByExercise) {
        const logged = exDays.get(day)
        if (logged) result.sets.push(...await replayExercise(store, ex, day, logged))
      }
    }
  } finally {
    vi.useRealTimers()
  }
  return result
}

/** One opening of the log sheet, saving each set in turn. */
async function replayExercise(
  store: ReturnType<typeof useWorkoutStore>, ex: Exercise, day: string, logged: WorkoutSet[],
): Promise<ReplayedSet[]> {
  const known = ex.sets.filter(s => setDayKey(s.date) < day)
  const publish = () => { store.exercises = [{ ...ex, sets: [...known] }] }
  publish()

  let sheet!: { next: ReturnType<typeof useNextSet>; ladder: ReturnType<typeof useUsualLadder> }
  const wrapper = mount({
    setup() {
      const draft = useSetDraft()
      const plates = usePlateStack(draft)
      const ladder = useUsualLadder(draft, plates)
      // The sheet opens on the routine whenever there is one, never on Last.
      const next = useNextSet(draft, plates, ladder, computed(() => false))
      draft.selectedExerciseId.value = ex.id
      ladder.openLadder(ex.id)
      ladder.settleNudgeOutcome(ex.id)
      sheet = { next, ladder }
      return () => null
    },
  })

  const out: ReplayedSet[] = []
  for (const [position, set] of logged.entries()) {
    await nextTick()
    const nudge = sheet.ladder.overloadNudge.value
    const offer = sheet.next.nextSet.value
    out.push({
      day,
      exercise: ex.name,
      position,
      outcome: judge(nudge !== null, offer, set),
      offered: offer && { weight: offer.weightLbs, reps: offer.reps },
      logged: { weight: set.weight, reps: set.reps },
    })
    known.push(set)
    publish()
    sheet.ladder.recordNudgeAcceptIfAny(ex.id, set.weight)
  }
  wrapper.unmount()
  return out
}

function judge(nudged: boolean, offer: { weightLbs: number; reps: number } | null, set: WorkoutSet): Outcome {
  if (!offer) return 'noOffer'
  if (nudged) return 'nudge'
  if (isSameSet(offer, { weightLbs: set.weight, reps: set.reps })) return 'oneTap'
  return isSameWeight(offer.weightLbs, set.weight) ? 'repsOff' : 'weightOff'
}

/** Skips days with no tagged work, which have no right answer. */
function replaySession(history: readonly Exercise[], day: string): ReplayedSession[] {
  const upTo = (last: (key: string) => boolean) =>
    history.map(ex => ({ ...ex, sets: ex.sets.filter(s => last(setDayKey(s.date))) }))
  const context = { knownGyms: [], gymByDay: {}, todayKey: day }
  const today = readSessions({ ...context, exercises: upTo(key => key <= day) }).find(s => s.day === day)
  if (!today) return []
  const guess = suggestSessions({ ...context, exercises: upTo(key => key < day) })[0]
  const same = (a: readonly string[], b: readonly string[]) => [...a].sort().join('\n') === [...b].sort().join('\n')
  return [{ day, right: guess !== undefined && same(guess.tags, today.tags), guessed: guess?.tags ?? null, trained: today.tags }]
}

export interface Scores {
  /** Sets logged, and the percent of them that were one tap. */
  sets: number
  oneTap: number
  /** Percent of sets by outcome. */
  outcomes: Record<Outcome, number>
  sessions: number
  sessionGuess: number
}

const percent = (part: number, whole: number) => whole === 0 ? 0 : Math.round((1000 * part) / whole) / 10

export function score({ sets, sessions }: Replay): Scores {
  const count = (o: Outcome) => percent(sets.filter(s => s.outcome === o).length, sets.length)
  return {
    sets: sets.length,
    oneTap: count('oneTap'),
    outcomes: { oneTap: count('oneTap'), repsOff: count('repsOff'), weightOff: count('weightOff'), nudge: count('nudge'), noOffer: count('noOffer') },
    sessions: sessions.length,
    sessionGuess: percent(sessions.filter(s => s.right).length, sessions.length),
  }
}

/** The latest weeks are held out: tune on `tuning`, and look at `heldOut` once, at the end. */
export const HELD_OUT_DAYS = 56

export function splitReplay(all: Replay): { tuning: Replay; heldOut: Replay } {
  const last = [...all.sets.map(s => s.day)].sort().pop() ?? ''
  const recent = (day: string) => daysBetweenISO(day, last) < HELD_OUT_DAYS
  return {
    tuning: { sets: all.sets.filter(s => !recent(s.day)), sessions: all.sessions.filter(s => !recent(s.day)) },
    heldOut: { sets: all.sets.filter(s => recent(s.day)), sessions: all.sessions.filter(s => recent(s.day)) },
  }
}
