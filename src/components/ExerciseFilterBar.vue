<!-- Gym and muscle groups in ONE row. The gym is a single chip
     that opens a menu: it changes at most once per workout, so it doesn't earn a
     row of its own. The menu is teleported, because the row scrolls sideways and
     would clip it, and its backdrop takes the tap that closes it, so that tap
     can't also hit whatever is underneath. -->
<template>
  <div class="wtFilterBarWrap">
    <div class="wtTagFilterBar wtFilterBar" role="group" aria-label="Filter exercises">
      <button
        v-if="gyms.length > 0"
        ref="gymTrigger"
        class="wtTagChip wtGymTrigger"
        aria-haspopup="menu"
        :aria-expanded="gymsOpen"
        :aria-label="`Gym: ${activeGym ?? 'all gyms'}`"
        @click="openGyms"
      >
        <span class="wtTagChipLabel">{{ activeGym ?? 'All Gyms' }}</span>
        <svg class="wtGymChevron" :class="{ expanded: gymsOpen }" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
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
    <Teleport to="body">
      <Transition name="gymMenu">
        <div v-if="gymsOpen && gyms.length > 0" class="gymMenuBackdrop" @click.self="closeGyms">
          <div
            ref="gymMenu"
            class="gymMenu"
            role="menu"
            aria-label="Gym"
            :style="menuPosition"
            @keydown="onMenuKeydown"
          >
            <button
              v-for="gym in [null, ...gyms]"
              :key="gym ?? ''"
              class="gymMenuItem"
              role="menuitemradio"
              :aria-checked="activeGym === gym"
              tabindex="-1"
              @click="pick(gym)"
            >
              <svg class="gymMenuCheck" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-if="activeGym === gym" d="M20 6L9 17l-5-5"/></svg>
              <span class="gymMenuLabel">{{ gym ?? 'All Gyms' }}</span>
            </button>
            <button class="gymMenuItem gymMenuManage" role="menuitem" tabindex="-1" @click="manage">
              <svg class="gymMenuCheck" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>
              <span class="gymMenuLabel">Manage Gyms</span>
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'

const props = defineProps<{
  gyms: readonly string[]
  activeGym: string | null
  /** In display order, likely ones first. */
  tags: readonly string[]
  activeTags: readonly string[]
  /** Whether any tag exists at all; a search can empty `tags` for a moment. */
  hasTags: boolean
}>()
const emit = defineEmits<{
  'pick-gym': [gym: string | null]
  'toggle-tag': [tag: string]
  'manage-gyms': []
  'manage-tags': []
}>()

const gymsOpen = ref(false)
const gymTrigger = ref<HTMLButtonElement | null>(null)
const gymMenu = ref<HTMLElement | null>(null)
const menuPosition = ref<Record<string, string>>({})

const EDGE = 16
const GAP = 8

async function openGyms() {
  const chip = gymTrigger.value!.getBoundingClientRect()
  menuPosition.value = {
    // The row scrolls sideways, so the chip can sit partly off screen.
    left: `${Math.max(EDGE, Math.round(chip.left))}px`,
    top: `${Math.round(chip.bottom) + GAP}px`,
  }
  gymsOpen.value = true
  await nextTick()
  gymMenu.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
}

function closeGyms() {
  gymsOpen.value = false
  gymTrigger.value?.focus({ preventScroll: true })
}

function pick(gym: string | null) {
  closeGyms()
  emit('pick-gym', gym)
}

function manage() {
  closeGyms() // first, so the manager hands focus back to the chip
  emit('manage-gyms')
}

function onMenuKeydown(e: KeyboardEvent) {
  const items = [...gymMenu.value!.querySelectorAll<HTMLElement>('.gymMenuItem')]
  const at = items.indexOf(document.activeElement as HTMLElement)
  const target = {
    ArrowDown: (at + 1) % items.length,
    ArrowUp: (at - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  }[e.key]
  if (target !== undefined) {
    e.preventDefault()
    items[target].focus()
  } else if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault()
    e.stopPropagation()
    closeGyms()
  }
}
</script>
