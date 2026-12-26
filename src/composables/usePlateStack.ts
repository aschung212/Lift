import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useWorkoutStore } from '../stores/workout'
import { platesToWeight, weightToPlates, defaultBarWeight, LBS_PLATES, KG_PLATES, type PlateSet } from '../lib/plateCalculator'
import { MAX_WEIGHT } from '../lib/inputLimits'
import { useWeightUnit } from './useWeightUnit'
import type { SetDraft } from './useSetDraft'

/** The plates loaded in the log sheet, kept in step with its weight field. */
export function usePlateStack({ selectedExerciseId, weight, weightStr }: SetDraft) {
  const store = useWorkoutStore()
  const { weightUnit } = useWeightUnit()

  const currentPlates = ref<number[]>([])
  const previousPlates = ref<number[]>([])

  const plateMode = computed(() => {
    const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
    return ex?.inputMode === 'plates'
  })

  const currentBarWeight = computed(() => {
    const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
    if (ex?.barWeight !== undefined) return ex.barWeight
    // Default: standard bar for per-side (45 lbs / 20 kg), 0 for total (machine)
    return isPerSide.value ? defaultBarWeight(weightUnit.value) : 0
  })

  const isPerSide = computed(() => {
    const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
    return (ex?.plateCountMode ?? 'per-side') === 'per-side'
  })

  const activeDenominations = computed(() =>
    weightUnit.value === 'kg' ? KG_PLATES : LBS_PLATES
  )

  /**
   * Decompose a DISPLAY-unit total into the stack the plate card should show.
   *
   * Every "load this weight into the plates" path goes through here so none of
   * them can forget an input: the display-unit denominations (LIFT-1211), the
   * exercise's bar, and — the one LIFT-1312 fixed — its loading mode. Before
   * this, five call sites passed the first two and none passed the third, so a
   * total-mode (machine) exercise decomposed every typed or tapped weight as
   * though half of it were needed and the card read 2× low against the field.
   */
  function platesForWeight(displayTotal: number): PlateSet | null {
    return weightToPlates(displayTotal, currentBarWeight.value, activeDenominations.value, isPerSide.value)
  }


  const plateCounts = computed(() => {
    const counts = new Map<number, number>()
    for (const p of currentPlates.value) counts.set(p, (counts.get(p) || 0) + 1)
    return counts
  })

  // Total shown by the plate card, in the user's DISPLAY unit. The whole plate
  // subsystem — denominations (KG_PLATES/LBS_PLATES), ex.barWeight, and this
  // total — operates in display units: kg users stack kg plates on a kg bar.
  // Canonical-lbs values cross the boundary only via displayWeight() on the way
  // in (ladder rungs) and toLbs() at set-save time. LIFT-1211: this computed was
  // named plateWeightLbs and fed through displayWeight(), which multiplied kg
  // users' already-kg totals by 0.4536 — every plate-mode set they logged was
  // silently corrupted.
  const plateWeightDisplay = computed(() =>
    platesToWeight(currentPlates.value, currentBarWeight.value, isPerSide.value)
  )

  function syncPlateWeight() {
    _plateSync = true
    weight.value = plateWeightDisplay.value
    nextTick(() => { _plateSync = false })
  }

  // Reverse sync: when weight changes from input/chips, update plates to match
  let _plateSync = false

  function syncPlatesFromWeight() {
    if (_plateSync || !plateMode.value) return
    const w = weight.value
    if (w === null || w <= 0) {
      currentPlates.value = []
      return
    }
    // w is already in display units — the same space as the denominations and
    // bar weight. Converting it to lbs here (pre-LIFT-1211) decomposed an lbs
    // total against kg plates for kg users.
    currentPlates.value = platesForWeight(w) || []
  }

  function addPlate(denom: number) {
    const preview = [...currentPlates.value, denom]
    const previewWeight = platesToWeight(preview, currentBarWeight.value, isPerSide.value)
    if (previewWeight > MAX_WEIGHT) return
    currentPlates.value = preview.sort((a, b) => b - a)
    syncPlateWeight()
  }

  function removePlate(denom: number) {
    const idx = currentPlates.value.indexOf(denom)
    if (idx === -1) return
    const updated = [...currentPlates.value]
    updated.splice(idx, 1)
    currentPlates.value = updated
    syncPlateWeight()
  }

  // Sync plate display when weight changes from input/chips (not from plate buttons).
  // Debounced to avoid recalculating plate combinations on every keystroke (LIFT-634).
  let _plateSyncTimer: ReturnType<typeof setTimeout> | null = null
  watch(weightStr, () => {
    if (!plateMode.value || _plateSync) return
    if (_plateSyncTimer) clearTimeout(_plateSyncTimer)
    _plateSyncTimer = setTimeout(syncPlatesFromWeight, 250)
  })

  onUnmounted(() => {
    if (_plateSyncTimer) clearTimeout(_plateSyncTimer)
  })

  return {
    currentPlates, previousPlates, plateMode,
    currentBarWeight, isPerSide, activeDenominations, plateCounts,
    platesForWeight, syncPlateWeight, syncPlatesFromWeight, addPlate, removePlate,
  }
}

export type PlateStack = ReturnType<typeof usePlateStack>
