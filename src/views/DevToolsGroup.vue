<template>
  <div class="settingsGroup">
    <div class="settingsHeader">Dev Tools</div>
    <div class="devToolsGrid">
      <button class="devBtn" @click="devResetOnboarding">Reset Onboarding</button>
      <button class="devBtn devBtnDanger" @click="devClearAll">Clear All Data</button>
    </div>
  </div>
</template>

<script setup lang="ts">
// Dev-only Settings group: onboarding reset and a full local wipe. SettingsSheet lazily imports this component ONLY when the
// build sets `import.meta.env.DEV` (the Vite dev server, including native live
// reload via CAPACITOR_DEV_URL) or VITE_E2E (the CI e2e build), so the whole
// group — and its chunk — is physically absent from a production bundle. That
// is the LIFT-1123 shape that keeps the dev sign-in button out of AuthScreen; an
// inline `v-if` would compile into SettingsSheet's render function and ship
// in every bundle, merely hidden.
//
// It used to be exactly that: an inline group behind a hostname test
// (localhost / 127. / 192.168. / 10.). The bundled Capacitor app is served
// from capacitor://localhost, so every native install tripped it, and the
// first physical-iPhone run of the App Store build rendered "Reset Onboarding" and
// "Clear All Data" as a normal settings group (#1425). A hostname says where
// the page came from, not whether a dev server is behind it — the gate is the
// build mode, and prodBundleGuard.test.ts + scripts/check-no-dev-surface.js
// pin this group's markers out of dist/.
//
// Every reload below is behind an explicit tap, which is why this file is on
// the USER_INITIATED allowlist of the guardedReload invariant (#1155).
import { clearIDB } from '../lib/durableStorage'

function devResetOnboarding() {
  localStorage.removeItem('onboarding-complete')
  localStorage.removeItem('user-progression')
  location.reload()
}

async function devClearAll() {
  localStorage.clear()
  await clearIDB()
  location.reload()
}
</script>
