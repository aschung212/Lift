<!-- Gym, suggested session and muscle groups in ONE row. The gym is a single chip
     that opens its options underneath: it changes at most once per workout, so it
     doesn't earn a permanent row of its own. -->
<template>
  <div class="wtFilterBarWrap">
    <div class="wtTagFilterBar wtFilterBar" role="group" aria-label="Filter exercises">
      <button
        v-if="gyms.length > 0"
        ref="gymTrigger"
        class="wtTagChip wtGymTrigger"
        :aria-expanded="gymsOpen"
        :aria-label="`Gym: ${activeGym ?? 'all gyms'}`"
        @click="gymsOpen = !gymsOpen"
      >
        <span class="wtTagChipLabel">{{ activeGym ?? 'All Gyms' }}</span>
        <svg class="wtGymChevron" :class="{ expanded: gymsOpen }" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <button
        v-if="suggestion"
        class="wtTagChip wtSuggestChip"
        :aria-label="`Suggested: ${suggestionParts.join(' at ')}`"
        @click="emit('apply-suggestion', suggestion)"
      >{{ suggestionParts.join(' · ') }}</button>
      <button
        v-for="tag in tags"
        :key="tag"
        :class="['wtTagChip', { wtTagChipActive: activeTags.includes(tag) }]"
        :aria-pressed="activeTags.includes(tag)"
        @click="emit('toggle-tag', tag)"
      >
        <span class="wtTagChipLabel">{{ tag }}</span>
      </button>
      <button
        v-if="hasTags"
        class="wtTagChip wtTagChipManage"
        aria-label="Manage tags"
        @click="emit('manage-tags')"
      ><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></button>
    </div>
    <div v-if="gymsOpen && gyms.length > 0" class="wtTagFilterBar wtFilterBar" role="group" aria-label="Filter by gym">
      <button
        :class="['wtTagChip', { wtTagChipActive: !activeGym }]"
        :aria-pressed="!activeGym"
        aria-label="Show exercises from all gyms"
        @click="pick(null)"
      >All Gyms</button>
      <button
        v-for="gym in gyms"
        :key="gym"
        :class="['wtTagChip', { wtTagChipActive: activeGym === gym }]"
        :aria-pressed="activeGym === gym"
        @click="pick(gym)"
      >
        <span class="wtTagChipLabel">{{ gym }}</span>
      </button>
      <button
        class="wtTagChip wtTagChipManage"
        aria-label="Manage gyms"
        @click="emit('manage-gyms')"
      ><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SessionCombo } from '../lib/sessionSuggestion'

const props = defineProps<{
  gyms: readonly string[]
  activeGym: string | null
  /** In display order, likely ones first. */
  tags: readonly string[]
  activeTags: readonly string[]
  /** Whether any tag exists at all; a search can empty `tags` for a moment. */
  hasTags: boolean
  suggestion: SessionCombo | null
}>()
const emit = defineEmits<{
  'pick-gym': [gym: string | null]
  'toggle-tag': [tag: string]
  'apply-suggestion': [combo: SessionCombo]
  'manage-gyms': []
  'manage-tags': []
}>()

const gymsOpen = ref(false)
const gymTrigger = ref<HTMLButtonElement | null>(null)

const suggestionParts = computed(() =>
  [props.suggestion?.tags.join(' + '), props.suggestion?.gym].filter(Boolean))

/** Tapping the current gym releases it, as it always has. */
function pick(gym: string | null) {
  emit('pick-gym', gym === props.activeGym ? null : gym)
  gymsOpen.value = false
  gymTrigger.value?.focus() // the tapped option is about to unmount
}
</script>
