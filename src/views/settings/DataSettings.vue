<template>
  <div>
    <!-- Apple Health (#1420): native iOS only. HealthKit has no web API, so the
         PWA's path into Health stays the Weight-tab CSV export (#1159). -->
    <div v-if="healthSyncSupported" class="settingsGroup">
      <div class="settingsHeader">Apple Health</div>
      <div class="settingsRow">
        <div class="settingsLabelGroup">
          <span id="health-sync-label" class="settingsLabel">Sync bodyweight</span>
          <span class="settingsHint">Adds each weigh-in to Health once. Edits and deletions stay in Logbook.</span>
        </div>
        <button
          :class="['glassToggle', { on: healthSyncEnabled }]"
          role="switch"
          :aria-checked="healthSyncEnabled"
          aria-labelledby="health-sync-label"
          @click="toggleHealthSync"
        >
          <span class="glassToggleThumb"></span>
        </button>
      </div>
      <div v-if="healthSyncEnabled || healthSyncStatus !== 'idle'" class="settingsRow">
        <span class="settingsHint" role="status">{{ healthSyncStatusText }}</span>
        <button v-if="healthSyncShowRetry" class="exportBtn" aria-label="Sync bodyweight to Apple Health now" @click="healthSyncNow()">Sync now</button>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Data</div>
      <div class="settingsRow">
        <span class="settingsLabel">Export</span>
        <div class="exportBtnGroup">
          <button class="exportBtn" @click="exportData('csv')" aria-label="Export data as CSV">CSV</button>
          <button class="exportBtn" @click="exportData('json')" aria-label="Export data as JSON">JSON</button>
        </div>
      </div>
      <div class="settingsRow">
        <span class="settingsLabel">Import</span>
        <div class="exportBtnGroup">
          <button class="exportBtn" @click="triggerImport" aria-label="Import workout data from CSV">CSV</button>
        </div>
        <input ref="importFileInput" type="file" accept=".csv" class="hiddenFileInput" aria-label="Import CSV file" @change="handleImportFile" />
      </div>
      <div v-if="importResult" class="settingsImportResult" role="status">
        <span v-if="importResult.error" class="settingsImportError">{{ importResult.error }}</span>
        <span v-else class="settingsImportSuccess">Imported {{ importResult.exercises }} exercise{{ importResult.exercises !== 1 ? 's' : '' }} with {{ importResult.sets }} sets ({{ importResult.format }})</span>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Training report</div>
      <div class="settingsRow">
        <div class="settingsSegment">
          <button v-for="p in (['month', 'quarter', 'year'] as const)" :key="p" :class="['settingsSegmentBtn', { active: reportPeriod === p }]" :aria-label="`${p} training report`" :aria-pressed="reportPeriod === p" @click="reportPeriod = p">{{ p === 'quarter' ? 'Quarter' : p === 'year' ? 'Year' : 'Month' }}</button>
        </div>
      </div>
      <div class="settingsRow">
        <button class="exportBtn exportBtnPrimary settingsWideBtn" @click="generateReport">Generate training report</button>
      </div>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Privacy</div>
      <div class="privacyTransparency" role="region" aria-label="Data transparency">
        <div class="privacyRow">
          <svg class="privacyIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M12 12h.01"/></svg>
          <span class="privacyText">Your data lives on your device first</span>
        </div>
        <div class="privacyRow">
          <svg class="privacyIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span class="privacyText">{{ user && !isGuest ? 'Synced over encrypted HTTPS' : 'Sign in to sync across devices' }}</span>
        </div>
        <div class="privacyRow">
          <svg class="privacyIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
          <span class="privacyText">No tracking, no ads, no data sales</span>
        </div>
      </div>
      <button class="settingsRow settingsRowBtn" @click="legalView = 'privacy'">
        <span class="settingsLabel">Privacy Policy</span>
        <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
      <button class="settingsRow settingsRowBtn" @click="legalView = 'terms'">
        <span class="settingsLabel">Terms of Service</span>
        <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>

    <!-- Legal modal (extracted to LegalSheet.vue) -->
    <LegalSheet :view="legalView" @close="legalView = null" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useWeightUnit } from '../../composables/useWeightUnit'
import { formatShortDate } from '../../lib/dates'
import { useProgressionStore } from '../../stores/progression'
import { useAuth } from '../../composables/useAuth'
import { useAnalytics } from '../../composables/useAnalytics'
import { hashUserId, buildJsonExport, buildCsvExport, downloadBlob } from '../../lib/dataExport'
import { buildTrainingReport, type ReportPeriod } from '../../lib/trainingReport'
import { renderReport, openReportWindow } from '../../lib/reportRenderer'
import { importCSV } from '../../lib/csvImport'
import { useWorkoutStore } from '../../stores/workout'
import { useBodyweightStore } from '../../stores/bodyweight'
import { useHealthSync } from '../../composables/useHealthSync'
import LegalSheet from '../../components/LegalSheet.vue'

const { weightUnit, displayWeight } = useWeightUnit()
const progressionStore = useProgressionStore()
const workoutStore = useWorkoutStore()
const bodyweightStore = useBodyweightStore()
// A local-only guest (LIFT-1083) has no account, so every account-shaped string
// in this sheet has to fork (LIFT-1310). `user` is TRUTHY for a guest — it holds
// the `guest-local` sentinel — so `isGuest` is the only thing that distinguishes
// them, and a bare `user ?` check reads as "signed in" when it isn't.
const { user, isGuest } = useAuth()
const { logEvent } = useAnalytics()

const legalView = ref<'privacy' | 'terms' | null>(null)

// ── Apple Health bodyweight sync (#1420, native iOS only) ──────────
const {
  isSupported: healthSyncSupported,
  enabled: healthSyncEnabled,
  status: healthSyncStatus,
  busy: healthSyncBusy,
  pendingCount: healthSyncPending,
  lastSyncedAt: healthSyncLastSyncedAt,
  enable: enableHealthSync,
  disable: disableHealthSync,
  syncNow: healthSyncNow,
} = useHealthSync()

const healthSyncStatusText = computed(() => {
  switch (healthSyncStatus.value) {
    case 'syncing':
      return 'Syncing…'
    case 'denied':
      return 'Health access is off. Turn it on in the Health app: Sharing › Apps & Services › Logbook.'
    case 'unavailable':
      return 'Apple Health isn’t available on this device.'
    case 'error':
      return 'Couldn’t write to Health. Tap Sync now to retry.'
    case 'idle':
      break
  }
  const n = healthSyncPending.value
  if (n > 0) return `${n} weigh-in${n === 1 ? '' : 's'} waiting`
  const last = healthSyncLastSyncedAt.value
  return last ? `Up to date · synced ${formatShortDate(last)}` : 'Up to date'
})

// "Sync now" only when a tap can change something: entries waiting, or a failed
// run to retry. It sits at the end of the row so appearing never shifts the text.
const healthSyncShowRetry = computed(
  () => healthSyncEnabled.value && !healthSyncBusy.value
    && (healthSyncPending.value > 0 || healthSyncStatus.value === 'error'),
)

async function toggleHealthSync() {
  if (healthSyncBusy.value) return
  if (healthSyncEnabled.value) {
    disableHealthSync()
    return
  }
  await enableHealthSync()
}
// ── Data export/import ─────────────────────────────────────────
async function exportData(format: 'csv' | 'json') {
  const timestamp = new Date().toISOString().slice(0, 10)
  const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'unknown'
  const userIdHash = user.value?.id ? await hashUserId(user.value.id) : 'anonymous'
  const metadata = { exportDate: new Date().toISOString(), appVersion, userIdHash }

  if (format === 'json') {
    const data = buildJsonExport(metadata, workoutStore.exercises, bodyweightStore.sortedEntries, {
      totalXP: progressionStore.totalXP,
      epoch: progressionStore.epoch,
      streakWeeks: progressionStore.streakWeeks,
      weeklyTarget: progressionStore.weeklyTarget,
      starterTheme: progressionStore.starterTheme,
      unlockedThemes: progressionStore.unlockedThemes,
      xpPerSet: progressionStore.xpPerSet,
    })
    downloadFile(`logbook-export-${timestamp}.json`, JSON.stringify(data, null, 2), 'application/json')
  } else {
    const csv = buildCsvExport(metadata, workoutStore.exercises, bodyweightStore.sortedEntries)
    downloadFile(`logbook-export-${timestamp}.csv`, csv, 'text/csv')
  }
  logEvent('data_export', { format })
}

function downloadFile(filename: string, content: string, mimeType: string) {
  downloadBlob(new Blob([content], { type: mimeType }), filename)
}

// ── Training Report ─────────────────────────────────────────────
const reportPeriod = ref<ReportPeriod>('month')

function generateReport() {
  const report = buildTrainingReport({
    exercises: workoutStore.exercises,
    bodyweight: bodyweightStore.sortedEntries,
    period: reportPeriod.value,
    toDisplayUnits: displayWeight,
    unitLabel: weightUnit.value === 'kg' ? 'kg' : 'lbs',
  })
  const html = renderReport(report)
  openReportWindow(html)
  logEvent('training_report', { period: reportPeriod.value })
}

// ── CSV Import ──────────────────────────────────────────────────
const importFileInput = ref<HTMLInputElement | null>(null)
const importResult = ref<{ exercises: number; sets: number; format: string; error?: string } | null>(null)

function triggerImport() {
  importResult.value = null
  importFileInput.value?.click()
}

function handleImportFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    const text = reader.result as string
    const result = importCSV(text)
    if (result.format === 'unknown' || result.exercises.length === 0) {
      importResult.value = { exercises: 0, sets: 0, format: 'unknown', error: 'Unrecognized format. Supported: Strong, Hevy, Logbook CSV.' }
      return
    }
    for (const ex of result.exercises) {
      const existingId = workoutStore.addExercise(ex.name, ex.tags, { sync: false })
      if (!existingId) continue
      for (const set of ex.sets) {
        workoutStore.logSet(existingId, set.weight, set.reps, set.date.slice(0, 10), { sync: false })
      }
    }
    importResult.value = { exercises: result.exercises.length, sets: result.totalSets, format: result.format }
    logEvent('data_import', { format: result.format, exercises: result.exercises.length, sets: result.totalSets })
  }
  reader.readAsText(file)
  if (importFileInput.value) importFileInput.value.value = ''
}
</script>
