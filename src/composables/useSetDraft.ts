import { computed, ref } from 'vue'
import { useWorkoutStore } from '../stores/workout'
import { todayISO } from '../lib/dates'

/**
 * The set being typed into the log sheet: which exercise, which day, and the
 * two fields. The sheet's other composables take this object, so each reads the
 * same refs and none of them needs the component.
 */
export function useSetDraft() {
  const store = useWorkoutStore()

  const editingSet = ref<{ exerciseId: string; setId: string } | null>(null)
  const selectedExerciseId = ref('')
  const date = ref(todayISO())

  // String-based raw inputs to avoid iOS keyboard dismissal on type="number"
  // Vue writing back the parsed number to el.value causes iOS Safari to dismiss
  // the keyboard after each keystroke. Using type="text" + inputmode avoids this.
  const weightStr = ref('')
  const repsStr = ref('')
  const weight = computed<number | null>({
    // The iOS decimal pad types the region's separator, so "82,5" is 82.5. A bare
    // parseFloat stops at the comma and would log 82.
    get: () => { const n = parseFloat(weightStr.value.replace(',', '.')); return isNaN(n) ? null : n },
    set: (v) => { weightStr.value = v === null ? '' : String(v) },
  })
  const reps = computed<number | null>({
    get: () => { const n = parseInt(repsStr.value); return isNaN(n) ? null : n },
    set: (v) => { repsStr.value = v === null ? '' : String(v) },
  })

  const isEditMode = computed(() => editingSet.value !== null)

  // True when logging a set for a known, pre-selected exercise
  const isLogForExercise = computed(() =>
    !isEditMode.value &&
    selectedExerciseId.value !== '' &&
    selectedExerciseId.value !== '__new__'
  )

  const selectedExerciseName = computed(() =>
    store.exercises.find(e => e.id === selectedExerciseId.value)?.name ?? ''
  )

  /**
   * The exercise the sheet is logging for — including in edit mode, where
   * `selectedExerciseId` is the edited set's exercise.
   */
  const selectedExercise = computed(() => store.exercises.find(e => e.id === selectedExerciseId.value))

  return {
    editingSet, selectedExerciseId, date,
    weightStr, repsStr, weight, reps,
    isEditMode, isLogForExercise, selectedExercise, selectedExerciseName,
  }
}

export type SetDraft = ReturnType<typeof useSetDraft>
