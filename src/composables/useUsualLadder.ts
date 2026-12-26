import { computed, onUnmounted, ref, watch } from 'vue'
import { useWorkoutStore, type UsualLadder, type UsualLadderRung } from '../stores/workout'
import { daysBetweenISO, setDayKey, todayISO } from '../lib/dates'
import { loadJSON } from '../lib/storage'
import { useToday } from '../lib/today'
import { useAnalytics } from './useAnalytics'
import { useHaptics } from './useHaptics'
import { useWeightUnit } from './useWeightUnit'
import type { PlateStack } from './usePlateStack'
import type { SetDraft } from './useSetDraft'

/**
 * The lifter's usual sets for an exercise, the one-tap save that commits the
 * next of them, and the nudge to go heavier than the last (#741).
 */
export function useUsualLadder(
  { selectedExerciseId, date, weightStr, repsStr, isEditMode, isLogForExercise }: SetDraft,
  { plateMode, currentPlates, platesForWeight, syncPlateWeight }: PlateStack,
) {
  const store = useWorkoutStore()
  const today = useToday()
  const { logEvent } = useAnalytics()
  const { impactLight } = useHaptics()
  const { weightUnit, displayWeight } = useWeightUnit()

  // Captured once per modal open so the ladder never reshuffles mid-session
  // (detection excludes today, so re-opening between sets yields the same rungs).
  const usualLadder = ref<UsualLadder | null>(null)

  // Mirrors the store's clustering tolerance — absorbs kg↔lbs float drift.
  const LADDER_MATCH_TOLERANCE = 1.0

  const ladderActive = computed(() =>
    usualLadder.value !== null &&
    !isEditMode.value &&
    isLogForExercise.value &&
    date.value === today.value
  )

  type RungState = 'done' | 'next' | 'skipped' | 'upcoming'

  // Doneness is derived entirely from today's logged sets in the store — it
  // survives modal close/reopen, set edits, and deletes with zero local state.
  const rungStates = computed<RungState[]>(() => {
    if (!ladderActive.value) return []
    const rungs = usualLadder.value!.rungs
    const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
    const todaySets = ex ? ex.sets.filter(s => setDayKey(s.date) === today.value) : []

    // Each today-set consumes the first pending rung within tolerance.
    const done = rungs.map(() => false)
    let maxTodayWeight = -Infinity
    for (const s of todaySets) {
      if (s.weight > maxTodayWeight) maxTodayWeight = s.weight
      for (let i = 0; i < rungs.length; i++) {
        if (!done[i] && Math.abs(rungs[i].weightLbs - s.weight) <= LADDER_MATCH_TOLERANCE) {
          done[i] = true
          break
        }
      }
    }
    // Beating the top rung (e.g. accepting the overload nudge) also completes it.
    const lastIdx = rungs.length - 1
    if (!done[lastIdx] && todaySets.some(s => s.weight >= rungs[lastIdx].weightLbs - LADDER_MATCH_TOLERANCE)) {
      done[lastIdx] = true
    }
    // Pending rungs lighter than today's heaviest are moot warm-ups → skipped.
    // Strict inequality keeps remaining repeat top-set rungs (e.g. 2nd of 3×225) pending.
    const states: RungState[] = rungs.map((rung, i) =>
      done[i] ? 'done'
        : todaySets.length > 0 && rung.weightLbs < maxTodayWeight - LADDER_MATCH_TOLERANCE ? 'skipped'
        : 'upcoming'
    )
    const nextIdx = states.indexOf('upcoming')
    if (nextIdx !== -1) states[nextIdx] = 'next'
    return states
  })

  const nextRungIndex = computed(() => rungStates.value.indexOf('next'))
  const nextRung = computed<UsualLadderRung | null>(() => {
    const i = nextRungIndex.value
    return i >= 0 ? usualLadder.value!.rungs[i] : null
  })

  const ladderDoneCount = computed(() =>
    rungStates.value.filter(s => s === 'done' || s === 'skipped').length
  )

  const ladderLabel = computed(() => {
    if (!usualLadder.value) return ''
    const total = usualLadder.value.rungs.length
    return ladderDoneCount.value === 0
      ? `Usual · ${total} sets`
      : `Usual · ${ladderDoneCount.value} of ${total}`
  })

  function fillFromRung(rung: UsualLadderRung) {
    if (plateMode.value) {
      // Rung weights are canonical lbs; the plate layer works in display units.
      const plates = platesForWeight(displayWeight(rung.weightLbs))
      if (plates) {
        currentPlates.value = plates
        syncPlateWeight()
      }
    } else {
      weightStr.value = String(displayWeight(rung.weightLbs))
    }
    repsStr.value = String(rung.reps)
    impactLight()
  }

  // Ghost prefill: with both fields empty the next rung shows as input
  // placeholders and Save commits it directly — one tap per habitual set.
  // Typing anything disarms it. Fields stay genuinely empty, so the settled
  // "fields cleared after save" pattern holds.
  //
  // Two extra disarm conditions guard the tap-tap-tap flow:
  // - ghostJustSaved: brief cooldown after a ghost save so an iOS double-tap
  //   can't silently log two rungs (the settled pattern's implicit guard —
  //   fields cleared → Save disabled — doesn't exist on the ghost path).
  // - overloadNudge visible: the nudge offers a heavier payload than the armed
  //   rung; presenting both would put two near-identical numbers with opposite
  //   tap semantics side by side. Save disarms until the user chooses (tap the
  //   nudge card, tap a chip, or type).
  const ghostJustSaved = ref(false)
  let _ghostRearmTimer: ReturnType<typeof setTimeout> | null = null
  const GHOST_REARM_MS = 500

  const ghostArmed = computed(() =>
    ladderActive.value &&
    nextRung.value !== null &&
    weightStr.value === '' &&
    repsStr.value === '' &&
    !plateMode.value &&
    !ghostJustSaved.value &&
    overloadNudge.value === null
  )

  // ── Overload nudge: rate-limited "go heavier" suggestion (#741) ───
  // Surfaces only at the natural decision point — the habitual top set is up
  // next — and only for high-confidence suggestions. Device-local UX state
  // (PLATE_HINT_KEY precedent): deliberately NOT in preferences (would enter
  // the Supabase sync payload) and NOT on Exercise (would trip LWW merge).
  const NUDGE_STORAGE_KEY = 'overload-nudge-state'
  // Suggested weight sits one store increment (5 lbs) above the habitual top set.
  const NUDGE_WEIGHT_INCREMENT = 5
  const NUDGE_BREAK_DAYS = 21
  // Cooldown ladder indexed by ignoredCount; ≥3 ignores mutes the exercise
  // until its habitual top weight actually changes (the silent escape hatch).
  const NUDGE_COOLDOWNS = [7, 14, 28]

  interface NudgeExerciseState {
    lastShownDay: string
    shownForWeightLbs: number
    outcome: 'pending' | 'accepted' | 'ignored'
    ignoredCount: number
  }
  interface NudgeState {
    lastGlobalShownDay: string
    byExercise: Record<string, NudgeExerciseState>
  }

  // Bumped on every write so the gate computed re-reads localStorage.
  const nudgeStateVersion = ref(0)

  function readNudgeState(): NudgeState {
    // Corrupted state falls back to fresh.
    return loadJSON<NudgeState>(NUDGE_STORAGE_KEY, { lastGlobalShownDay: '', byExercise: {} })
  }

  function writeNudgeState(state: NudgeState) {
    localStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify(state))
    nudgeStateVersion.value++
  }

  /**
   * Settles a pending nudge outcome lazily at modal open. Merely closing the
   * modal or skipping a day is NOT an ignore — only a later session whose top
   * set stayed below the suggestion counts. Also forgives a muted exercise
   * once its habitual top weight actually moves.
   */
  function settleNudgeOutcome(exerciseId: string) {
    const state = readNudgeState()
    const mine = state.byExercise[exerciseId]
    if (!mine) return
    let changed = false

    if (mine.outcome === 'pending' && mine.lastShownDay !== todayISO()) {
      const ex = store.exercises.find(e => e.id === exerciseId)
      const topByDay = new Map<string, number>()
      for (const s of ex?.sets ?? []) {
        const day = setDayKey(s.date)
        if (day <= mine.lastShownDay) continue
        topByDay.set(day, Math.max(topByDay.get(day) ?? 0, s.weight))
      }
      // The user's next session after the nudge answers "did they take it?"
      const firstDayAfter = [...topByDay.keys()].sort()[0]
      if (firstDayAfter !== undefined) {
        const top = topByDay.get(firstDayAfter)!
        if (top >= mine.shownForWeightLbs - LADDER_MATCH_TOLERANCE) {
          mine.outcome = 'accepted'
          mine.ignoredCount = 0
        } else {
          mine.outcome = 'ignored'
          mine.ignoredCount++
        }
        changed = true
      }
    }

    // Mute escape hatch: the habitual top weight moved → forgive past ignores.
    const topRung = usualLadder.value?.rungs[usualLadder.value.rungs.length - 1]
    if (mine.ignoredCount >= NUDGE_COOLDOWNS.length && topRung &&
        Math.abs(topRung.weightLbs - (mine.shownForWeightLbs - NUDGE_WEIGHT_INCREMENT)) > LADDER_MATCH_TOLERANCE) {
      mine.ignoredCount = 0
      changed = true
    }

    if (changed) writeNudgeState(state)
  }

  /** Rounds a raw-lbs suggestion UP to the next achievable display increment (5 lbs / 2.5 kg). */
  function roundUpDisplayWeight(lbs: number): number {
    if (weightUnit.value === 'kg') {
      return Math.ceil((lbs * 0.453592) / 2.5) * 2.5
    }
    return Math.ceil(lbs / 5) * 5
  }

  const overloadNudge = computed(() => {
    void nudgeStateVersion.value // re-evaluate after state writes
    // Gate 1: log mode for an existing exercise, today, both fields empty.
    if (!ladderActive.value || weightStr.value !== '' || repsStr.value !== '') return null
    // Gate 2: the habitual top set is the one up next.
    const rungs = usualLadder.value!.rungs
    if (nextRungIndex.value !== rungs.length - 1) return null
    // Gate 3: the data strongly supports going heavier (today's in-progress
    // session excluded — its partial top set would mask the signal).
    const id = selectedExerciseId.value
    const suggestion = store.getOverloadSuggestion(id, todayISO())
    if (!suggestion || suggestion.confidence !== 'high') return null
    const topRung = rungs[rungs.length - 1]
    // Gate 4 (deload guard): last session never reached the usual top — don't push.
    const prior = store.getLastSession(id, todayISO())
    if (!prior || prior.sets.length === 0) return null
    const priorTop = Math.max(...prior.sets.map(s => s.weight))
    if (priorTop < topRung.weightLbs - LADDER_MATCH_TOLERANCE) return null
    // Gate 5 (break guard): coming back from 3+ weeks off — ease back in.
    const today = todayISO()
    if (daysBetweenISO(prior.date, today) > NUDGE_BREAK_DAYS) return null
    // Gate 6: rate limits.
    const state = readNudgeState()
    const mine = state.byExercise[id]
    const shownTodayForMe = mine?.lastShownDay === today
    // One nudge per calendar day across ALL exercises (same-day re-show of
    // this exercise's own instance is allowed — consistency, not nagging).
    if (state.lastGlobalShownDay === today && !shownTodayForMe) return null
    if (shownTodayForMe && mine.outcome !== 'pending') return null
    if (mine && !shownTodayForMe) {
      const cooldown = NUDGE_COOLDOWNS[Math.min(mine.ignoredCount, NUDGE_COOLDOWNS.length - 1)]
      if (mine.ignoredCount >= NUDGE_COOLDOWNS.length) return null // muted
      if (daysBetweenISO(mine.lastShownDay, today) < cooldown) return null
    }

    return {
      weightLbs: suggestion.weight,
      displayWeight: roundUpDisplayWeight(suggestion.weight),
      reps: suggestion.reps,
      fromWeightLbs: topRung.weightLbs,
      fromReps: topRung.reps,
    }
  })

  // Record "shown" once per (exercise, calendar day); same-day modal reopens
  // re-show the same instance without re-counting.
  watch(overloadNudge, (n) => {
    if (!n) return
    const id = selectedExerciseId.value
    const today = todayISO()
    const state = readNudgeState()
    const mine = state.byExercise[id]
    if (mine?.lastShownDay === today) return
    state.byExercise[id] = {
      lastShownDay: today,
      shownForWeightLbs: n.weightLbs,
      outcome: 'pending',
      ignoredCount: mine?.ignoredCount ?? 0,
    }
    state.lastGlobalShownDay = today
    writeNudgeState(state)
    logEvent('overload_nudge_shown')
  })

  /** Tapping the card fills the fields — it never saves. The user can edit, then Save. */
  function acceptOverloadNudge() {
    const n = overloadNudge.value
    if (!n) return
    if (plateMode.value) {
      // n.displayWeight is already display units — decompose it directly.
      const plates = platesForWeight(n.displayWeight)
      if (plates) {
        currentPlates.value = plates
        syncPlateWeight()
      }
    } else {
      weightStr.value = String(n.displayWeight)
    }
    repsStr.value = String(n.reps)
    impactLight()
  }

  /** Called from saveSet: a logged set at or above the suggested weight accepts the nudge. */
  function recordNudgeAcceptIfAny(exerciseId: string, savedWeightLbs: number) {
    const state = readNudgeState()
    const mine = state.byExercise[exerciseId]
    if (!mine || mine.outcome !== 'pending' || mine.lastShownDay !== todayISO()) return
    if (savedWeightLbs >= mine.shownForWeightLbs - LADDER_MATCH_TOLERANCE) {
      mine.outcome = 'accepted'
      mine.ignoredCount = 0
      writeNudgeState(state)
      logEvent('overload_nudge_accepted')
    }
  }

  function clearGhostTimer() {
    if (_ghostRearmTimer) { clearTimeout(_ghostRearmTimer); _ghostRearmTimer = null }
  }

  /** Disarm briefly after a one-tap save, so an accidental double-tap can't log two rungs. */
  function pauseGhost() {
    clearGhostTimer()
    ghostJustSaved.value = true
    _ghostRearmTimer = setTimeout(() => { ghostJustSaved.value = false }, GHOST_REARM_MS)
  }

  function openLadder(exerciseId: string) {
    usualLadder.value = store.getUsualLadder(exerciseId, todayISO())
  }

  function closeLadder() {
    usualLadder.value = null
    ghostJustSaved.value = false
    clearGhostTimer()
  }

  onUnmounted(clearGhostTimer)

  return {
    usualLadder, ladderActive, rungStates, nextRungIndex, nextRung, ladderLabel, fillFromRung,
    ghostArmed, pauseGhost, openLadder, closeLadder,
    overloadNudge, settleNudgeOutcome, acceptOverloadNudge, recordNudgeAcceptIfAny,
  }
}
