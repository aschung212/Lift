<template>
  <div>
    <div class="settingsGroup">
      <div class="settingsHeader">While training</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span id="settings-wake-lock-label" class="settingsLabel">Keep screen on</span>
          <span class="settingsHint">During rest timer and logging</span>
        </div>
        <button
          :class="['glassToggle', { on: prefs.experience.screenWakeLock }]"
          @click="toggleExperience('screenWakeLock')"
          role="switch"
          :aria-checked="prefs.experience.screenWakeLock"
          aria-labelledby="settings-wake-lock-label"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Warmup sets</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span class="settingsLabel">Warmup threshold</span>
          <span class="settingsHint">Sets below {{ Math.round(prefs.filters.warmupThreshold * 100) }}% of top e1RM are warmups</span>
        </div>
      </div>
      <div class="settingsRow">
        <input
          type="range"
          class="settingsRange"
          min="50"
          max="95"
          step="5"
          :value="Math.round(prefs.filters.warmupThreshold * 100)"
          @input="prefs.setWarmupThreshold(Number(($event.target as HTMLInputElement).value) / 100)"
          :aria-label="`Warmup threshold: ${Math.round(prefs.filters.warmupThreshold * 100)}%`"
          aria-valuemin="50"
          aria-valuemax="95"
          :aria-valuenow="Math.round(prefs.filters.warmupThreshold * 100)"
        />
        <span class="settingsRangeValue">{{ Math.round(prefs.filters.warmupThreshold * 100) }}%</span>
      </div>
      <div class="settingsRow">
        <span class="settingsHint">
          Use the "Hide warmups" toggle in the timeline or exercise detail to filter classified warmup sets from view.
        </span>
      </div>
    </div>

    <!-- Intensity presets (#776): tappable % chips in the log-set Intensity lens -->
    <div class="settingsGroup">
      <div class="settingsHeader">Intensity Presets</div>
      <div
        v-for="p in prefs.intensityPresets"
        :key="p"
        class="settingsRow settingsPresetRow"
      >
        <div class="iosStepper">
          <button
            class="iosStepperBtn"
            @click="adjustPreset(p, -1)"
            :disabled="nextPresetValue(prefs.intensityPresets, p, -1) === null"
            :aria-label="`Lower ${p}% preset`"
          >−</button>
          <span class="iosStepperValue">{{ p }}%</span>
          <button
            class="iosStepperBtn"
            @click="adjustPreset(p, 1)"
            :disabled="nextPresetValue(prefs.intensityPresets, p, 1) === null"
            :aria-label="`Raise ${p}% preset`"
          >+</button>
        </div>
        <button
          class="settingsPresetDelete"
          @click="deletePreset(p)"
          :aria-label="`Delete ${p}% preset`"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
      <p v-if="!prefs.intensityPresets.length" class="settingsHint settingsPresetEmpty">
        No presets — the Intensity lens shows just the slider. Add one below.
      </p>
      <button
        class="settingsPresetAdd"
        @click="addPreset"
        :disabled="prefs.intensityPresets.length >= MAX_INTENSITY_PRESETS"
      >+ Add preset</button>
      <div class="settingsRow">
        <span class="settingsHint">
          Tap these in the log-set Intensity lens to jump straight to a training intensity. The slider stays for one-off values.
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usePreferencesStore } from '../../stores/preferences'
import { MAX_INTENSITY_PRESETS, nextPresetValue, pickNewPresetValue } from '../../lib/intensityTable'
import { useExperienceToggle } from '../../composables/useExperienceToggle'

const prefs = usePreferencesStore()
const { toggleExperience } = useExperienceToggle()

// ── Intensity presets editor (#776) ────────────────────────────
// Edits the global preset list shown as tappable chips in the log-set Intensity
// lens. Pure step/add logic lives in intensityTable.ts (unit-tested); these
// thin wrappers apply the result through the store (which dedupes/sorts/persists).
function adjustPreset(value: number, dir: 1 | -1) {
  const next = nextPresetValue(prefs.intensityPresets, value, dir)
  if (next === null) return
  prefs.setIntensityPresets(prefs.intensityPresets.map(p => (p === value ? next : p)))
}

function deletePreset(value: number) {
  prefs.setIntensityPresets(prefs.intensityPresets.filter(p => p !== value))
}

function addPreset() {
  const candidate = pickNewPresetValue(prefs.intensityPresets)
  if (candidate === null) return
  prefs.setIntensityPresets([...prefs.intensityPresets, candidate])
}
</script>
