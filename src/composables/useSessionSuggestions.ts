/**
 * How the predicted session (`lib/sessionSuggestion.ts`) shows up in the one
 * filter row: likely muscle groups come first, and a combo chip appears only
 * when it saves something a single tag tap wouldn't do, which is changing the gym
 * or picking several groups at once.
 *
 * A suggestion is only ever applied by a tap. Applying a guess by itself would
 * hide exercises from a lifter who never asked for a filter.
 */
import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type { Exercise } from '../stores/workout'
import { loadGymDayLog, recordGymDay } from '../lib/gymDayLog'
import { suggestSessions, type SessionCombo } from '../lib/sessionSuggestion'

export interface UseSessionSuggestionsOptions {
  activeExercises: () => Exercise[]
  allGyms: () => readonly string[]
  /** Reactive local day (`useToday`), so the suggestion moves on at midnight. */
  today: Readonly<Ref<string>>
  activeGymFilter: Ref<string | null>
  effectiveGymFilter: ComputedRef<string | null>
  /** The tag chips the filter stack would show, in their plain order. */
  filteredTags: ComputedRef<string[]>
  activeTagFilters: Ref<string[]>
  searchQuery: Ref<string>
}

export function useSessionSuggestions(options: UseSessionSuggestionsOptions) {
  const { activeGymFilter, effectiveGymFilter, filteredTags, activeTagFilters, searchQuery, today } = options
  const gymByDay = shallowRef(loadGymDayLog())
  /** The day the gym was last chosen by hand. The lifter knows where they are. */
  const gymPickedOn = ref<string | null>(null)
  const gymPickedToday = computed(() => gymPickedOn.value === today.value)

  const suggestions = computed(() => suggestSessions({
    exercises: options.activeExercises(),
    knownGyms: options.allGyms(),
    gymByDay: gymByDay.value,
    todayKey: today.value,
    atGym: gymPickedToday.value ? effectiveGymFilter.value : null,
  }))

  /** The combo chip, naming only what it would change. Null when it adds nothing. */
  const suggestion = computed<SessionCombo | null>(() => {
    const top = suggestions.value[0]
    if (!top || activeTagFilters.value.length > 0 || searchQuery.value.trim()) return null
    const gym = gymPickedToday.value || top.gym === effectiveGymFilter.value ? null : top.gym
    return gym !== null || top.tags.length > 1 ? { gym, tags: top.tags } : null
  })

  /**
   * Tag chips, likely ones first. A selection never reorders them, except that
   * a tag the combo chip already offers takes that chip's place once applied.
   */
  const orderedTags = computed(() => {
    const offered = suggestion.value?.tags ?? []
    const likely = [...new Set(suggestions.value.flatMap(s => s.tags))]
      .filter(t => filteredTags.value.includes(t) && !offered.includes(t))
    const rest = filteredTags.value.filter(t => !likely.includes(t))
    return [...likely, ...(offered.length === 1 ? rest.filter(t => t !== offered[0]) : rest)]
  })

  function applySuggestion(combo: SessionCombo): void {
    if (combo.gym !== null) activeGymFilter.value = combo.gym
    activeTagFilters.value = [...combo.tags]
  }

  function pickGym(gym: string | null): void {
    gymPickedOn.value = today.value
    activeGymFilter.value = gym
  }

  /** Note where a set was logged. Only for today: a backfill says nothing about where. */
  function noteSetLogged(day: string): void {
    if (day !== today.value || !effectiveGymFilter.value) return
    gymByDay.value = recordGymDay(gymByDay.value, day, effectiveGymFilter.value)
  }

  return { suggestion, orderedTags, applySuggestion, pickGym, noteSetLogged }
}
