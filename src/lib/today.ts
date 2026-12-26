/**
 * The local calendar day as REACTIVE state.
 *
 * `todayISO()` inside a computed is read once and then cached: nothing it
 * depends on changes at midnight, so the computed keeps answering yesterday.
 * An installed PWA (and the Capacitor app) is resumed from the background far
 * more often than it is cold-started, and every tab sits under `<KeepAlive>`,
 * so a lifter who left Logbook open overnight came back to "Finish workout ·
 * 24 sets today" for the session they finished yesterday, a calendar circling
 * the wrong day, and "today" on every row trained the day before.
 *
 * Anything RENDERED from the current day reads `useToday()`. An event handler
 * that needs the day at the moment of a tap keeps calling `todayISO()`.
 */
import { readonly, shallowRef, type Ref } from 'vue'
import { todayISO } from './dates'
import { onForegroundResume } from './foregroundResume'

const today = shallowRef(todayISO())

/** Re-read the clock. A no-op for every consumer unless the day has changed. */
export function refreshToday(): void {
  today.value = todayISO()
}

/** The current local day key (YYYY-MM-DD), updated when the day rolls over. */
export function useToday(): Readonly<Ref<string>> {
  // The module can have been loaded on an earlier day than its consumer mounts.
  refreshToday()
  return readonly(today)
}

/**
 * Keep `useToday()` current: on every return to the foreground (timers are
 * suspended while the app is backgrounded), and at local midnight for a session
 * left on screen. Called once from App.vue; returns a teardown.
 */
export function setupDayRollover(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null

  function arm(): void {
    if (timer) clearTimeout(timer)
    const now = new Date()
    // One second past midnight, so an early-firing timer can't re-read the old day.
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
    timer = setTimeout(tick, next.getTime() - now.getTime())
  }

  function tick(): void {
    refreshToday()
    arm()
  }

  const stopResume = onForegroundResume(tick)
  tick()

  return () => {
    stopResume()
    if (timer) clearTimeout(timer)
  }
}
