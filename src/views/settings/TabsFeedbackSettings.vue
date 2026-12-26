<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">Tabs</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span id="settings-feature-weight-label" class="settingsLabel">Weight tab</span>
          <span class="settingsHint">Turning it off keeps your weigh-ins</span>
        </div>
        <button
          :class="['glassToggle', { on: prefs.features.weight }]"
          @click="toggleWeightTab"
          role="switch"
          :aria-checked="prefs.features.weight"
          aria-labelledby="settings-feature-weight-label"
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
          <span id="settings-sounds-label" class="settingsLabel">Sounds</span>
          <span class="settingsHint">Saves, PRs, finished workouts</span>
        </div>
        <button
          :class="['glassToggle', { on: prefs.experience.sounds }]"
          @click="toggleExperience('sounds')"
          role="switch"
          :aria-checked="prefs.experience.sounds"
          aria-labelledby="settings-sounds-label"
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

// Workouts and Calendar are the app, so only the Weight tab can be hidden.
function toggleWeightTab() {
  prefs.toggleFeature('weight')
  logEvent('feature_toggle', { feature: 'weight', enabled: prefs.features.weight })
}
</script>
