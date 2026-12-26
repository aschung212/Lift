import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useWorkoutStore, type PlateCountMode } from '../stores/workout'
import { usePreferencesStore } from '../stores/preferences'
import { searchExerciseDatabase, type ExerciseEntry } from '../lib/exerciseDatabase'
import { sanitizeGymName, MAX_GYMS } from '../lib/gyms'
import { defaultBarWeight } from '../lib/plateCalculator'
import { useGymActions } from './useGymActions'
import { useWeightUnit } from './useWeightUnit'

/** The log sheet's "New Exercise" fields: name, suggestions, tags, gyms and plates. */
export function useNewExerciseForm() {
  const store = useWorkoutStore()
  const prefs = usePreferencesStore()
  const gymActions = useGymActions()
  const { weightUnit, displayWeight } = useWeightUnit()
  const allGyms = computed(() => prefs.gyms)

  const newExerciseName = ref('')
  const newExerciseTags = ref<string[]>([])
  const newExerciseTagInput = ref('')
  const newExercisePlateMode = ref(false)
  const newExercisePlateCountMode = ref<PlateCountMode>('per-side')
  const newExerciseBarWeight = ref(defaultBarWeight(weightUnit.value))

  // ── Exercise database suggestions ──────────────────────────────
  //
  // ARIA APG combobox-with-listbox (LIFT-1304). The popup used to be
  // mouse/touch-only — every option was tabindex="-1" and reachable only through
  // @mousedown/@touchstart — so a keyboard user watched suggestions appear and
  // then had to retype the whole name (WCAG 2.1.1, Level A). Activation runs
  // through `aria-activedescendant`, which keeps DOM focus (and the caret, and
  // the iOS keyboard) in the text field while arrowing through options.
  const EXERCISE_SUGGESTIONS_ID = 'wt-exercise-suggestions'
  const suggestionOptionId = (i: number) => `${EXERCISE_SUGGESTIONS_ID}-opt-${i}`

  const exerciseSuggestions = computed(() =>
    searchExerciseDatabase(
      newExerciseName.value,
      store.exercises.map(e => e.name),
    ),
  )

  // Escape — and picking an option — closes the popup without clearing the
  // field. Stored as the query it was dismissed AT rather than a boolean so the
  // next keystroke re-opens it for free: a boolean reset by a watcher would race
  // `selectExerciseSuggestion`, which changes the name and dismisses in one tick.
  const suggestionsDismissedFor = ref<string | null>(null)
  const suggestionsOpen = computed(() =>
    exerciseSuggestions.value.length > 0 &&
    suggestionsDismissedFor.value !== newExerciseName.value,
  )

  /** Index of the active option; -1 = none, i.e. the typed value stands (APG). */
  const activeSuggestionIndex = ref(-1)
  const activeSuggestionId = computed(() =>
    suggestionsOpen.value && activeSuggestionIndex.value >= 0
      ? suggestionOptionId(activeSuggestionIndex.value)
      : undefined,
  )
  // A changed query means a changed list, so a held index would point at a
  // different exercise — or past the end of a shorter one.
  watch(exerciseSuggestions, () => { activeSuggestionIndex.value = -1 })

  /**
   * Clears popup state that is keyed to a specific query. Without this a stale
   * `suggestionsDismissedFor` would silently suppress the list the next time the
   * user typed that exact name.
   */
  function resetExerciseSuggestions() {
    suggestionsDismissedFor.value = null
    activeSuggestionIndex.value = -1
  }

  function onExerciseNameKeydown(e: KeyboardEvent) {
    const items = exerciseSuggestions.value
    if (e.key === 'Escape') {
      if (!suggestionsOpen.value) return
      // Swallow it: the log overlay carries `@keydown.escape="closeModal"`, so an
      // un-stopped keydown would close the whole sheet, not just the popup —
      // discarding the half-typed exercise the user was only trying to un-filter.
      e.preventDefault()
      e.stopPropagation()
      suggestionsDismissedFor.value = newExerciseName.value
      activeSuggestionIndex.value = -1
      return
    }
    if (items.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!suggestionsOpen.value) {
        // Re-open a popup that Escape dismissed, landing on the nearest end.
        suggestionsDismissedFor.value = null
        activeSuggestionIndex.value = e.key === 'ArrowDown' ? 0 : items.length - 1
        return
      }
      if (activeSuggestionIndex.value < 0) {
        activeSuggestionIndex.value = e.key === 'ArrowDown' ? 0 : items.length - 1
      } else {
        const delta = e.key === 'ArrowDown' ? 1 : -1
        activeSuggestionIndex.value =
          (activeSuggestionIndex.value + delta + items.length) % items.length
      }
      return
    }
    // Home/End are deliberately NOT hijacked — in a combobox with an editable
    // text field they belong to the caret, not to the option list.
    if (e.key === 'Enter' && suggestionsOpen.value && activeSuggestionIndex.value >= 0) {
      e.preventDefault()
      selectExerciseSuggestion(items[activeSuggestionIndex.value])
    }
  }

  function selectExerciseSuggestion(entry: ExerciseEntry) {
    newExerciseName.value = entry.name
    newExerciseTags.value = [...entry.tags]
    if (entry.inputMode === 'plates') {
      newExercisePlateMode.value = true
      // Database bar weights are lbs figures, but the stepper edits display
      // units and rounds to whole numbers (LIFT-1211), so convert and round:
      // the 45 lb standard bar lands on 20 kg, matching defaultBarWeight().
      newExerciseBarWeight.value = entry.barWeight === undefined
        ? defaultBarWeight(weightUnit.value)
        : Math.round(displayWeight(entry.barWeight))
    }
    // Choosing an option closes the popup (APG). Dismissing AT the chosen name
    // means any further keystroke re-opens it.
    suggestionsDismissedFor.value = entry.name
    activeSuggestionIndex.value = -1
  }

  const newTagInputEl = useTemplateRef<HTMLInputElement>('newTagInputEl')
  const newTagAdding = ref(false)

  function startNewTagAdd() {
    newTagAdding.value = true
    nextTick(() => newTagInputEl.value?.focus())
  }

  function addNewExerciseTag() {
    const tag = newExerciseTagInput.value.trim()
    if (tag) {
      if (!newExerciseSessionTags.value.includes(tag)) newExerciseSessionTags.value.push(tag)
      if (!newExerciseTags.value.includes(tag)) newExerciseTags.value.push(tag)
    }
    newExerciseTagInput.value = ''
    nextTick(() => newTagInputEl.value?.focus())
  }

  function finishNewTagAdd() {
    const tag = newExerciseTagInput.value.trim()
    if (tag) {
      if (!newExerciseSessionTags.value.includes(tag)) newExerciseSessionTags.value.push(tag)
      if (!newExerciseTags.value.includes(tag)) newExerciseTags.value.push(tag)
    }
    newExerciseTagInput.value = ''
    newTagAdding.value = false
  }


  const newExerciseSessionTags = ref<string[]>([])

  const allNewExerciseTags = computed(() => {
    const all = new Set([...store.allTags, ...newExerciseTags.value, ...newExerciseSessionTags.value])
    return [...all]
  })

  function toggleNewExerciseTag(tag: string) {
    if (newExerciseTags.value.includes(tag)) {
      newExerciseTags.value = newExerciseTags.value.filter(t => t !== tag)
    } else {
      newExerciseTags.value.push(tag)
    }
  }

  // ── Gym membership for a new exercise (#984) ────────────────────
  // Mirrors EditExerciseModal's inline-add flow, minus the emit hop: this
  // component already owns `gymActions`, so a typed gym is created in the
  // preferences store immediately and `allGyms` picks it up reactively. That
  // is why there is no "session gyms" list like `newExerciseSessionTags` —
  // the gym list is authoritative the moment the name is committed.
  const newExerciseGyms = ref<string[]>([])
  const newExerciseGymInput = ref('')
  const newGymInputEl = useTemplateRef<HTMLInputElement>('newGymInputEl')
  const newGymAdding = ref(false)

  function startNewGymAdd() {
    newGymAdding.value = true
    nextTick(() => newGymInputEl.value?.focus())
  }

  /** Commit typed text as a gym: create it if new, then select it locally. */
  function commitNewExerciseGym() {
    const name = sanitizeGymName(newExerciseGymInput.value)
    newExerciseGymInput.value = ''
    if (!name) return
    if (!allGyms.value.includes(name)) {
      if (allGyms.value.length >= MAX_GYMS) return
      if (!gymActions.createGym(name)) return
    }
    if (!newExerciseGyms.value.includes(name)) newExerciseGyms.value.push(name)
  }

  function addNewExerciseGym() {
    commitNewExerciseGym()
    nextTick(() => newGymInputEl.value?.focus())
  }

  function finishNewGymAdd() {
    commitNewExerciseGym()
    newGymAdding.value = false
  }

  function toggleNewExerciseGym(gym: string) {
    if (newExerciseGyms.value.includes(gym)) {
      newExerciseGyms.value = newExerciseGyms.value.filter(g => g !== gym)
    } else {
      newExerciseGyms.value.push(gym)
    }
  }

  /** Empty the name, tags and gyms. The plate settings are reset by `resetNewExercisePlates`. */
  function clearNewExercise() {
    newExerciseName.value = ''
    resetExerciseSuggestions()
    newExerciseTags.value = []
    newExerciseSessionTags.value = []
    newExerciseTagInput.value = ''
    newExerciseGyms.value = []
    newExerciseGymInput.value = ''
    newGymAdding.value = false
  }

  function resetNewExercisePlates() {
    newExercisePlateMode.value = false
    newExercisePlateCountMode.value = 'per-side'
    newExerciseBarWeight.value = defaultBarWeight(weightUnit.value)
  }

  /** Add the exercise to the store and return its id, or null if the store refused it. */
  function createNewExercise(): string | null {
    // Text typed but not yet added counts, so tapping Save doesn't drop it.
    const pendingTag = newExerciseTagInput.value.trim()
    if (pendingTag && !newExerciseTags.value.includes(pendingTag)) {
      newExerciseTags.value.push(pendingTag)
    }
    commitNewExerciseGym()
    const id = store.addExercise(newExerciseName.value, newExerciseTags.value, { gyms: newExerciseGyms.value })
    if (!id) return null
    if (newExercisePlateMode.value) {
      store.setExerciseInputMode(id, 'plates')
      store.setExercisePlateCountMode(id, newExercisePlateCountMode.value)
      const ex = store.exercises.find(e => e.id === id)
      if (ex) ex.barWeight = newExerciseBarWeight.value
    }
    clearNewExercise()
    resetNewExercisePlates()
    return id
  }

  return {
    newExerciseName, newExerciseTags, newExerciseTagInput, newExerciseGyms, newExerciseGymInput,
    newExercisePlateMode, newExercisePlateCountMode, newExerciseBarWeight,
    EXERCISE_SUGGESTIONS_ID, suggestionOptionId, exerciseSuggestions, suggestionsOpen,
    activeSuggestionIndex, activeSuggestionId, onExerciseNameKeydown, selectExerciseSuggestion,
    newTagAdding, startNewTagAdd, addNewExerciseTag, finishNewTagAdd,
    allNewExerciseTags, toggleNewExerciseTag,
    newGymAdding, startNewGymAdd, addNewExerciseGym, finishNewGymAdd, toggleNewExerciseGym,
    clearNewExercise, resetNewExercisePlates, createNewExercise,
  }
}
