/**
 * Haptic feedback composable.
 *
 * Prefers Capacitor Haptics (available when wrapped as a native app),
 * falls back to the Web Vibration API (Android browsers), and silently
 * no-ops when neither is available (desktop, iOS Safari).
 *
 * Respects the user's `experience.haptics` preference: when the toggle is
 * off (Settings → Tabs & Feedback → Haptics), impact/notification calls no-op.
 */

import { usePreferencesStore } from '../stores/preferences'

interface CapacitorHaptics {
  impact(options: { style: string }): Promise<void>
  notification(options: { type: string }): Promise<void>
}

let capacitorHaptics: CapacitorHaptics | null = null
let capacitorChecked = false

function hapticsAllowed(): boolean {
  // Defensive: Pinia may not be active (e.g. some test setups).
  try {
    const prefs = usePreferencesStore()
    return prefs.experience?.haptics !== false
  } catch {
    return true
  }
}

async function getCapacitorHaptics(): Promise<CapacitorHaptics | null> {
  if (capacitorChecked) return capacitorHaptics
  capacitorChecked = true
  try {
    // Only use Capacitor Haptics when running as a native app.
    // The web shim throws "not implemented on web" for haptic methods.
    const core = await import('@capacitor/core')
    if (!core.Capacitor.isNativePlatform()) return null
    const mod = await import('@capacitor/haptics')
    capacitorHaptics = mod.Haptics as unknown as CapacitorHaptics
    return capacitorHaptics
  } catch {
    return null
  }
}

function vibrate(ms: number | number[]): void {
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    navigator.vibrate(ms)
  }
}

/** `fallback` is the vibration used where there is no native haptic engine. */
async function play(native: (haptics: CapacitorHaptics) => Promise<void>, fallback: number | number[]): Promise<void> {
  if (!hapticsAllowed()) return
  const haptics = await getCapacitorHaptics()
  if (haptics) await native(haptics)
  else vibrate(fallback)
}

export function useHaptics() {
  return {
    /** Light tap — use for routine actions like logging a set */
    impactLight: () => play(h => h.impact({ style: 'Light' }), 10),
    /** Heavy tap — use for significant milestones */
    impactHeavy: () => play(h => h.impact({ style: 'Heavy' }), 40),
    /** Success notification pattern — use for PR celebrations */
    notifySuccess: () => play(h => h.notification({ type: 'Success' }), [15, 50, 15]),
  }
}
