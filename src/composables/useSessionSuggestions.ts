/**
 * The suggested gym + muscle-group combos above the filter rows, and what
 * tapping one does. The prediction is `lib/sessionSuggestion.ts`; this binds it
 * to the live filters.
 *
 * A suggestion is only ever applied by a tap. Applying a guess by itself would
 * hide exercises from a lifter who never asked for a filter.
 */
import { computed, shallowRef, type ComputedRef, type Ref } from 'vue'
import type { Exercise } from '../stores/workout'
import { loadGymDayLog, recordGymDay } from '../lib/gymDayLog'
import { isSameCombo, suggestSessions, type SessionCombo } from '../lib/sessionSuggestion'

export interface UseSessionSuggestionsOptions {
  activeExercises: () => Exercise[]
  allGyms: () => readonly string[]
  /** Reactive local day (`useToday`), so the row moves on at midnight. */
  today: Readonly<Ref<string>>
  activeGymFilter: Ref<string | null>
  effectiveGymFilter: ComputedRef<string | null>
  activeTagFilters: Ref<string[]>
  searchQuery: Ref<string>
}

export function useSessionSuggestions(options: UseSessionSuggestionsOptions) {
  const { activeGymFilter, effectiveGymFilter, activeTagFilters, searchQuery, today } = options
  const gymByDay = shallowRef(loadGymDayLog())

  const suggestions = computed(() => suggestSessions({
    exercises: options.activeExercises(),
    knownGyms: options.allGyms(),
    gymByDay: gymByDay.value,
    todayKey: today.value,
  }))

  const isActive = (combo: SessionCombo): boolean =>
    isSameCombo(combo, effectiveGymFilter.value, activeTagFilters.value)

  /** Apply a combo, or clear its tags again when it is already applied. */
  function toggleSuggestion(combo: SessionCombo): void {
    const wasActive = isActive(combo)
    searchQuery.value = ''
    if (wasActive) {
      // The gym stays: changing your mind about legs doesn't move you elsewhere.
      if (combo.tags.length === 0) activeGymFilter.value = null
      activeTagFilters.value = []
      return
    }
    if (combo.gym !== null) activeGymFilter.value = combo.gym
    activeTagFilters.value = [...combo.tags]
  }

  /** Note where a set was logged. Only for today: a backfill says nothing about where. */
  function noteSetLogged(day: string): void {
    if (day !== today.value || !effectiveGymFilter.value) return
    gymByDay.value = recordGymDay(gymByDay.value, day, effectiveGymFilter.value)
  }

  return { suggestions, isActive, toggleSuggestion, noteSetLogged }
}
