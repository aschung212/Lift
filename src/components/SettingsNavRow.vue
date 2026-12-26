<template>
  <button class="settingsRow settingsRowBtn settingsNavRow" :aria-haspopup="opensDialog ? 'dialog' : undefined">
    <svg v-if="$slots.default" class="settingsNavIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><slot /></svg>
    <span class="settingsLabel settingsNavLabel">{{ label }}</span>
    <span v-if="value" class="settingsHint settingsNavValue">{{ value }}</span>
    <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
  </button>
</template>

<script setup lang="ts">
// One row of the Settings root list. The optional default slot is the icon's SVG
// paths (24x24 stroke); `value` is the setting's current value, or what is inside.
defineProps<{
  label: string
  value?: string | number
  /** Opens a manager modal over Settings rather than a page inside it. */
  opensDialog?: boolean
}>()
</script>
