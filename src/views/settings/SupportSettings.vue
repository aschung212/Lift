<template>
  <div>
    <div ref="supportGroupEl" class="settingsGroup">
      <div class="settingsHeader">Support</div>
      <button class="settingsRow settingsRowBtn" :disabled="appShareInFlight" @click="shareLift">
        <span class="settingsLabel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="vertical-align: -2px; margin-right: 6px; color: var(--accent-text)"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
          Share Logbook
        </span>
        <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
      <div v-if="appShareFeedback" class="settingsImportResult" role="status">
        <span class="settingsImportSuccess">{{ appShareFeedback }}</span>
      </div>
      <!-- App Review 1.5: a way to reach a person from inside the app. -->
      <a class="settingsRow settingsRowBtn settingsLink" :href="`mailto:${LEGAL_CONTACT_EMAIL}`">
        <span class="settingsLabel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="vertical-align: -2px; margin-right: 6px; color: var(--accent-text)" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22 6 12 13 2 6"/></svg>
          Contact Support
        </span>
        <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </a>
      <!-- Web only: outside the US storefront, App Review 3.1.1 bars links to
           any payment method other than in-app purchase. -->
      <template v-if="!isNative">
        <a class="settingsRow settingsRowBtn settingsLink" href="https://github.com/sponsors/aschung212" target="_blank" rel="noopener" @click="onSupportTap('github_sponsors')">
          <span class="settingsLabel">
            <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16" style="vertical-align: -2px; margin-right: 6px; color: var(--accent-text)"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
            Sponsor on GitHub
          </span>
          <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </a>
        <a class="settingsRow settingsRowBtn settingsLink" href="https://buymeacoffee.com/aschung212" target="_blank" rel="noopener" @click="onSupportTap('buymeacoffee')">
          <span class="settingsLabel">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" style="vertical-align: -2px; margin-right: 6px; color: var(--accent-text)"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>
            Buy Me a Coffee
          </span>
          <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </a>
        <p class="settingsGroupNote">
          Your support covers sync server costs. Logbook stays ad-free and never sells your data.
        </p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useAnalytics } from '../../composables/useAnalytics'
import { useAppShare } from '../../composables/useAppShare'
import { LEGAL_CONTACT_EMAIL } from '../../lib/legalCopy'
import { isNative } from '../../lib/platform'

const { logEvent, supportFunnel } = useAnalytics()

// ── Share the app (word-of-mouth loop, #713) ───────────────────
const { shareApp, isSharing: appShareInFlight } = useAppShare()
const appShareFeedback = ref<string | null>(null)
let appShareFeedbackTimer: ReturnType<typeof setTimeout> | null = null

async function shareLift() {
  appShareFeedback.value = null
  const res = await shareApp()
  logEvent('app_share', { outcome: res.kind })
  // The native/Web Share sheet is its own confirmation; only the clipboard
  // fallback and error paths need an inline status line.
  if (res.kind === 'copied') appShareFeedback.value = 'Link copied to clipboard'
  else if (res.kind === 'unavailable') appShareFeedback.value = 'Sharing unavailable on this device'
  else if (res.kind === 'error') appShareFeedback.value = 'Could not share — try again'
  if (appShareFeedback.value) {
    if (appShareFeedbackTimer) clearTimeout(appShareFeedbackTimer)
    appShareFeedbackTimer = setTimeout(() => { appShareFeedback.value = null }, 3000)
  }
}
// ── Supporter conversion funnel (LIFT-906) ─────────────────────
// Instrument the Support-group CTAs so tip-jar vs. subscription can be a
// data-driven decision before any IAP is wired. Taps fire on each external
// CTA; the default navigation is left untouched.
function onSupportTap(cta: 'github_sponsors' | 'buymeacoffee') {
  supportFunnel('tap', { cta })
}

// The impression is the TOP of the funnel, so it must mean "the user actually
// saw the Support CTAs", not merely "opened Settings". They have a page of their
// own now, but the observer stays: it still answers for what is on screen rather
// than for what was mounted. Fires once per visit to the page.
const supportGroupEl = ref<HTMLElement | null>(null)
let supportObserver: IntersectionObserver | null = null
let impressionLogged = false

function armSupportImpression() {
  if (impressionLogged || isNative) return // no Support CTAs on native
  const el = supportGroupEl.value
  if (!el) return
  // Platforms without IntersectionObserver (should not happen on iOS 12.2+ /
  // modern Chromium) fall back to the old open-time proxy so the funnel top is
  // never silently empty.
  if (typeof IntersectionObserver === 'undefined') {
    impressionLogged = true
    supportFunnel('impression')
    return
  }
  supportObserver = new IntersectionObserver((entries) => {
    if (impressionLogged) return
    if (entries.some((e) => e.isIntersecting)) {
      impressionLogged = true
      supportFunnel('impression')
      disarmSupportImpression()
    }
  })
  supportObserver.observe(el)
}

function disarmSupportImpression() {
  supportObserver?.disconnect()
  supportObserver = null
}

onMounted(armSupportImpression)
onUnmounted(() => {
  disarmSupportImpression()
  if (appShareFeedbackTimer) clearTimeout(appShareFeedbackTimer)
})
</script>
