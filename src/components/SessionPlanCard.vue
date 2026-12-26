<template>
  <!-- The last session in the current scope (gym + tags) as a day-level
       checklist (#1256). History is the template: there is no authoring
       surface. A row opens the normal log sheet. -->
  <section class="wtSessionPlan" aria-label="Session plan">
    <button
      class="wtSessionPlanToggle"
      :aria-expanded="expanded"
      :aria-controls="listId"
      @click="toggle"
    >
      <svg class="wtSessionPlanIcon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
      <span class="wtSessionPlanTitleBlock">
        <span class="wtSessionPlanTitle">{{ label }}</span>
        <span class="wtSessionPlanMeta">
          <template v-if="plan.doneTotal > 0">{{ plan.doneTotal }}/{{ plan.plannedTotal }} sets · {{ dayLabel }}</template>
          <template v-else>{{ plan.items.length }} {{ plan.items.length === 1 ? 'exercise' : 'exercises' }} · {{ plan.plannedTotal }} {{ plan.plannedTotal === 1 ? 'set' : 'sets' }} · {{ dayLabel }}</template>
        </span>
      </span>
      <span class="wtSessionPlanChevron" :class="{ expanded: expanded }" aria-hidden="true">›</span>
    </button>
    <ul v-if="expanded" :id="listId" class="wtSessionPlanList">
      <li v-for="item in plan.items" :key="item.exerciseId" class="wtSessionPlanItem">
        <button
          :class="['wtSessionPlanRow', { wtSessionPlanRowDone: item.doneSets >= item.plannedSets }]"
          @click="emit('log', item.exerciseId)"
          :aria-label="rowLabel(item)"
        >
          <span class="wtSessionPlanNameBlock">
            <span class="wtSessionPlanName">{{ item.name }}</span>
            <span class="wtSessionPlanRowMeta">
              {{ item.plannedSets }} {{ item.plannedSets === 1 ? 'set' : 'sets' }}<template v-if="item.topSet"> · top {{ topSetLoad(item) }} × {{ item.topSet.reps }}</template>
            </span>
          </span>
          <span v-if="item.doneSets >= item.plannedSets" class="wtSessionPlanCheck" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
          </span>
          <span v-else class="wtSessionPlanProgress" aria-hidden="true">{{ item.doneSets }}/{{ item.plannedSets }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SessionPlan, SessionPlanItem } from '../lib/sessionPlan'
import { useAnalytics } from '../composables/useAnalytics'

const props = defineProps<{
  plan: SessionPlan
  /** "Repeat last session", or the tag's name when one filter narrows it. */
  label: string
  /** The words for an item's heaviest set, which need the exercise and the unit. */
  topSetLoad: (item: SessionPlanItem) => string
}>()

const emit = defineEmits<{ log: [exerciseId: string] }>()

const { logEvent } = useAnalytics()

const expanded = ref(false)
const listId = 'wt-session-plan-list'

/** Reference day, formatted via local midnight (a bare YYYY-MM-DD in
 *  `new Date` parses as UTC and renders yesterday for US timezones). */
const dayLabel = computed(() => {
  return new Date(props.plan.day + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
})

function toggle() {
  expanded.value = !expanded.value
  if (expanded.value) {
    logEvent('session_plan_expanded', { exercises: props.plan.items.length })
  }
}

/** Replaces the row's visible text for a screen reader, so it restates the top set (#1488). */
function rowLabel(item: SessionPlanItem): string {
  const top = item.topSet ? `, top set ${props.topSetLoad(item)} × ${item.topSet.reps}` : ''
  return `${item.name}, ${Math.min(item.doneSets, item.plannedSets)} of ${item.plannedSets} sets done${top}. Log a set.`
}
</script>
