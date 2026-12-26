<!-- One-tap gym + muscle-group combos predicted from history. The row stays put
     when one is applied (the chip reads as pressed), so nothing below it moves. -->
<template>
  <div class="wtTagFilterBar wtSuggestBar" role="group" aria-label="Suggested for today">
    <span class="wtSuggestLabel" aria-hidden="true">Suggested</span>
    <button
      v-for="combo in suggestions"
      :key="label(combo)"
      :class="['wtTagChip', 'wtSuggestChip', { wtTagChipActive: isActive(combo) }]"
      :aria-pressed="isActive(combo)"
      @click="emit('toggle', combo)"
    >
      <span v-if="combo.tags.length > 0" class="wtTagChipLabel">{{ combo.tags.join(' + ') }}</span>
      <span v-if="combo.gym" :class="combo.tags.length > 0 ? 'wtSuggestGym' : 'wtTagChipLabel'">{{ combo.gym }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { SessionCombo } from '../lib/sessionSuggestion'

defineProps<{
  suggestions: readonly SessionCombo[]
  isActive: (combo: SessionCombo) => boolean
}>()
const emit = defineEmits<{ toggle: [combo: SessionCombo] }>()

const label = (c: SessionCombo): string => JSON.stringify([c.gym, c.tags])
</script>
