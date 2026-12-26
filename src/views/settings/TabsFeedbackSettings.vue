<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">Visible tabs</div>
      <div
        v-for="tab in TAB_DEFS"
        :key="tab.id"
        class="settingsRow"
      >
        <span :id="'settings-feature-' + tab.id + '-label'" class="settingsLabel">{{ tab.label }}</span>
        <button
          :class="['glassToggle', { on: prefs.features[tab.id] }]"
          @click="toggleFeature(tab.id)"
          :disabled="prefs.features[tab.id] && prefs.enabledCount <= 1"
          role="switch"
          :aria-checked="prefs.features[tab.id]"
          :aria-labelledby="'settings-feature-' + tab.id + '-label'"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Feedback</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span id="settings-haptics-label" class="settingsLabel">Haptics</span>
          <span class="settingsHint">Taps, PRs, timer end</span>
        </div>
        <button
          :class="['glassToggle', { on: prefs.experience.haptics }]"
          @click="toggleExperience('haptics')"
          role="switch"
          :aria-checked="prefs.experience.haptics"
          aria-labelledby="settings-haptics-label"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span id="settings-celebrations-label" class="settingsLabel">Celebrations</span>
          <span class="settingsHint">PR bursts & weekly goal hits</span>
        </div>
        <button
          :class="['glassToggle', { on: prefs.experience.prCelebrations }]"
          @click="toggleExperience('prCelebrations')"
          role="switch"
          :aria-checked="prefs.experience.prCelebrations"
          aria-labelledby="settings-celebrations-label"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAnalytics } from '../../composables/useAnalytics'
import { usePreferencesStore } from '../../stores/preferences'
import { useExperienceToggle } from '../../composables/useExperienceToggle'

const prefs = usePreferencesStore()
const { logEvent } = useAnalytics()
const { toggleExperience } = useExperienceToggle()

function toggleFeature(featureId: string) {
  prefs.toggleFeature(featureId)
  logEvent('feature_toggle', { feature: featureId, enabled: prefs.features[featureId] })
}

// ── Tab definitions (for feature toggles) ──────────────────────
const TAB_DEFS = [
  { id: 'workouts', label: 'Workouts' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'weight', label: 'Weight' },
]
</script>
