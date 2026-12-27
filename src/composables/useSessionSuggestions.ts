/**
 * How the predicted session (`lib/sessionSuggestion.ts`) drives the filter row:
 * the list opens on today's likely gym and muscle groups, and likely tags come
 * first so a wrong guess is one tap from right.
 *
 * It is applied once a day, never over a choice made by hand, and the row always
 * shows what is in force. While the guess stands unconfirmed:
 *   - picking another muscle group REPLACES it rather than adding to it, and
 *     the gym follows to where that group is usually trained;
 *   - picking another gym predicts again for that gym;
 *   - searching looks through everything, or "bench" on a predicted leg day
 *     would find nothing. The guess returns when the search is cleared.
 */
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import type { Exercise } from '../stores/workout'
import { loadDayFilter, saveDayFilter } from '../lib/dayFilter'
import { loadGymDayLog, recordGymDay } from '../lib/gymDayLog'
import { suggestSessions } from '../lib/sessionSuggestion'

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
  toggleTagFilter: (tag: string) => void
}

/** A set this recent on the previous day means the workout runs past midnight. */
const STILL_TRAINING_MS = 3 * 60 * 60 * 1000

export function useSessionSuggestions(options: UseSessionSuggestionsOptions) {
  const { activeGymFilter, effectiveGymFilter, filteredTags, activeTagFilters, searchQuery, today } = options
  const gymByDay = shallowRef(loadGymDayLog())
  /** The day the gym was last chosen by hand. The lifter knows where they are. */
  const gymPickedOn = ref<string | null>(null)

  /** True while the filter in force is the prediction, untouched. */
  const predicted = ref(false)

  /** Demo data is not this lifter's schedule. */
  const exercises = computed(() => options.activeExercises().filter(e => !e.sample))

  const suggestions = computed(() => suggestSessions({
    exercises: exercises.value,
    knownGyms: options.allGyms(),
    gymByDay: gymByDay.value,
    todayKey: today.value,
    atGym: gymPickedOn.value === today.value ? effectiveGymFilter.value : null,
  }))

  /**
   * Tag chips, likely ones first. Selecting one never reorders them. A gym that
   * was only guessed hides no muscle group: on a day guessed wrong, the right
   * one may be trained at another gym.
   */
  const orderedTags = computed(() => {
    const tags = predicted.value
      ? [...new Set(options.activeExercises().flatMap(e => e.tags ?? []))].sort((a, b) => a.localeCompare(b))
      : filteredTags.value
    const likely = [...new Set(suggestions.value.flatMap(s => s.tags))].filter(t => tags.includes(t))
    return [...likely, ...tags.filter(t => !likely.includes(t))]
  })

  // ── Applying it ─────────────────────────────────────────────────
  /** The day whose filter is settled: predicted, restored, or chosen by hand. */
  let settledOn: string | null = null
  /** The prediction, set aside for as long as a search runs. */
  let setAside: { gym: string | null; tags: string[] } | null = null

  const stillTraining = () => exercises.value.some(e =>
    e.sets.some(s => s.createdAt && Date.now() - Date.parse(s.createdAt) < STILL_TRAINING_MS))

  function settle(): void {
    if (settledOn === today.value || exercises.value.length === 0) return
    if (settledOn !== null && stillTraining()) {
      settledOn = today.value
      return
    }
    predicted.value = false
    setAside = null
    const chosen = loadDayFilter(today.value)
    if (chosen) {
      settledOn = today.value
      if (chosen.gymPicked) gymPickedOn.value = today.value
      activeTagFilters.value = chosen.tags.filter(t => exercises.value.some(e => e.tags?.includes(t)))
      return
    }
    // Never change the list under someone who is already using it.
    if (searchQuery.value.trim() || (settledOn === null && activeTagFilters.value.length > 0)) return
    const top = suggestions.value[0]
    if (!top) return
    settledOn = today.value
    predicted.value = true
    if (top.gym !== null) activeGymFilter.value = top.gym
    activeTagFilters.value = [...top.tags]
  }

  // Exercises and gyms can both arrive after mount (a first sync), so keep
  // trying until there is something to predict from.
  watch([suggestions, today], settle, { immediate: true })

  watch(searchQuery, (query) => {
    if (query.trim() && predicted.value) {
      setAside = { gym: activeGymFilter.value, tags: activeTagFilters.value }
      predicted.value = false
      activeGymFilter.value = null
      activeTagFilters.value = []
    } else if (!query.trim() && setAside) {
      activeGymFilter.value = setAside.gym
      activeTagFilters.value = setAside.tags
      setAside = null
      predicted.value = true
    } else if (!query.trim()) {
      settle() // one that came due during the search
    }
  }, { flush: 'sync' })

  /** From here the filter is the lifter's own, and stays so until tomorrow. */
  function chosenByHand(): void {
    predicted.value = false
    setAside = null
    settledOn = today.value
    saveDayFilter({
      day: today.value,
      gymPicked: gymPickedOn.value === today.value,
      tags: activeTagFilters.value,
    })
  }

  function toggleTag(tag: string): void {
    if (predicted.value && !activeTagFilters.value.includes(tag)) {
      const usualGym = suggestions.value.find(s => s.tags.includes(tag))?.gym
      if (usualGym) activeGymFilter.value = usualGym
      else if (!filteredTags.value.includes(tag)) activeGymFilter.value = null
      activeTagFilters.value = []
    }
    // Toggling clears the search, which must not bring the guess in.
    setAside = null
    settledOn = today.value
    options.toggleTagFilter(tag)
    chosenByHand()
  }

  function pickGym(gym: string | null): void {
    const repredict = predicted.value && gym !== null
    gymPickedOn.value = today.value
    activeGymFilter.value = gym
    if (repredict) activeTagFilters.value = [...(suggestions.value[0]?.tags ?? [])]
    chosenByHand()
  }

  /** Note where a set was logged. Only for today: a backfill says nothing about where. */
  function noteSetLogged(day: string): void {
    if (day !== today.value || !effectiveGymFilter.value) return
    gymByDay.value = recordGymDay(gymByDay.value, day, effectiveGymFilter.value)
  }

  return { orderedTags, toggleTag, pickGym, noteSetLogged }
}
