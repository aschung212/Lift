<template>
  <div>
    <div class="settingsGroup">
      <button class="settingsSignOut" @click="confirmSignOut">{{ isGuest ? 'Exit Guest Mode' : 'Sign Out' }}</button>
    </div>

    <div class="settingsGroup">
      <div class="settingsHeader">Danger Zone</div>
      <button class="settingsRow settingsRowBtn settingsDeleteAccount" @click="showDeleteAccountConfirm">
        <span class="settingsLabel">{{ deleteActionLabel }}</span>
        <svg class="settingsChevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>

    <!-- Delete account confirmation dialog -->
    <Teleport to="body">
      <Transition name="undoToast">
        <div v-if="deleteAccountOpen" class="confirmOverlay" @click.self="deleteAccountOpen = false" @keydown.escape.stop="deleteAccountOpen = false">
          <div class="confirmSheet deleteConfirmSheet" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-desc">
            <p id="delete-title" class="confirmMessage deleteConfirmTitle">{{ deleteActionLabel }}</p>
            <p id="delete-desc" class="deleteConfirmDesc">{{ deleteActionDesc }}</p>
            <label class="deleteConfirmLabel" for="delete-confirm-input">Type <strong>DELETE</strong> to confirm</label>
            <input
              id="delete-confirm-input"
              v-model="deleteConfirmText"
              class="deleteConfirmInput"
              type="text"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="DELETE"
            />
            <p v-if="deleteError" class="deleteConfirmError" role="alert">{{ deleteError }}</p>
            <div class="confirmActions">
              <button class="confirmBtn confirmBtnCancel" @click="deleteAccountOpen = false">Cancel</button>
              <button
                class="confirmBtn deleteConfirmBtn"
                :disabled="deleteConfirmText !== 'DELETE' || deletingAccount"
                @click="executeDeleteAccount"
              >
                {{ deletingAccount ? 'Deleting…' : 'Delete Everything' }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useAuth } from '../../composables/useAuth'
import { useAnalytics } from '../../composables/useAnalytics'
import { useFocusTrap } from '../../composables/useFocusTrap'
import { syncQueueStats } from '../../lib/syncActivity'

const emit = defineEmits<{
  /** SettingsSheet hosts the one confirmation dialog. */
  confirm: [message: string, onConfirm: () => void]
  close: []
  'sign-out': []
}>()

// A local-only guest (LIFT-1083) has no account, so every account-shaped string
// in this sheet has to fork (LIFT-1310). `user` is TRUTHY for a guest — it holds
// the `guest-local` sentinel — so `isGuest` is the only thing that distinguishes
// them, and a bare `user ?` check reads as "signed in" when it isn't.
const { isGuest, deleteAccount } = useAuth()
const { logEvent } = useAnalytics()

// ── Delete account state ──────────────────────────────────────────
const deleteAccountOpen = ref(false)
const deleteConfirmText = ref('')
const deletingAccount = ref(false)
const deleteError = ref('')

// Both the Danger Zone row and the dialog title it opens read from ONE label
// (LIFT-1310) — the title is the alertdialog's accessible name, so a divergence
// would announce a different action than the one the user just tapped. For a
// guest there is no account to delete: LIFT-1301 skips both server stages of
// `deleteAccount`, leaving a local wipe, which is what the copy now says. The
// description drops "you will not be able to sign back in" for the same reason —
// a guest lands on the auth gate afterwards and can tap "Continue as guest"
// again immediately.
const deleteActionLabel = computed(() => (isGuest.value ? 'Delete All Data' : 'Delete Account'))
const deleteActionDesc = computed(() => (isGuest.value
  ? 'This will permanently erase all your workout data and settings from this device. This action cannot be undone.'
  : 'This will permanently delete your account and erase all your workout data and settings. You will not be able to sign back in. This action cannot be undone.'))

function showDeleteAccountConfirm() {
  deleteConfirmText.value = ''
  deleteError.value = ''
  deletingAccount.value = false
  deleteAccountOpen.value = true
  logEvent('delete_account_opened')
}

async function executeDeleteAccount() {
  if (deleteConfirmText.value !== 'DELETE') return
  deletingAccount.value = true
  deleteError.value = ''
  try {
    await deleteAccount()
    deleteAccountOpen.value = false
    emit('close')
    logEvent('account_deleted')
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : 'Deletion failed. Please try again.'
    deletingAccount.value = false
  }
}

// Signing out wipes the device, so say when that loses something (#1557).
const unsentChanges = computed(() => Math.max(syncQueueStats.value.pending, syncQueueStats.value.journaled))

function confirmSignOut() {
  // App.vue routes a guest here to `exitGuestMode()`, which keeps every logged
  // workout on the device — so say so, next to a row that erases them.
  const message = isGuest.value
    ? 'Exit guest mode? Your workouts stay on this device.'
    : unsentChanges.value > 0
      ? `Sign out? ${unsentChanges.value === 1 ? '1 change has' : `${unsentChanges.value} changes have`} not reached your account yet and will be lost.`
      : 'Sign out?'
  emit('confirm', message, () => {
    emit('close')
    emit('sign-out')
  })
}
// A dialog that says aria-modal has to hold focus: without this it stayed on the
// row behind, so Tab walked the page underneath and Escape was handled by the
// sheet instead of the dialog (#1302).
const deleteFocus = useFocusTrap()
watch(deleteAccountOpen, async (open) => {
  if (!open) { deleteFocus.deactivate(); return }
  await nextTick()
  const el = document.querySelector<HTMLElement>('.deleteConfirmSheet')
  if (el) deleteFocus.activate(el, { focusContainer: true })
})
</script>
