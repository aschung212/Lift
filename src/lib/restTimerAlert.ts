import { Capacitor } from '@capacitor/core'
import { REST_AGAIN_ACTION } from '../composables/useRestTimerIntent'

/**
 * The rest-complete alert in the iPhone app.
 *
 * iOS stops the page's timers soon after the phone locks, so a countdown that
 * runs in JavaScript cannot announce its own end. The alert is therefore handed
 * to iOS when the rest starts, with the time it is due, and withdrawn when the
 * rest is paused, restarted or stopped. On the web `useNotification` still does
 * this job as well as a page can.
 */
const ALERT_ID = 793
const ACTION_TYPE = 'REST_COMPLETE'

/** False on the web, and in a native build whose shell lacks the plugin (#1423). */
export function canScheduleRestAlert(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications')
}

// Each call waits for the one before it. Pausing right after starting would
// otherwise let the cancel reach iOS before the schedule it is meant to undo.
let queue: Promise<void> = Promise.resolve()

function enqueue(step: () => Promise<void>): Promise<void> {
  queue = queue.then(step).catch(() => { /* the alert is optional; the timer is not */ })
  return queue
}

async function clear(): Promise<void> {
  const { LocalNotifications } = await import('@capacitor/local-notifications')
  await LocalNotifications.cancel({ notifications: [{ id: ALERT_ID }] })
  await LocalNotifications.removeDeliveredNotificationsById({ ids: [ALERT_ID] })
}

/** Ask iOS to announce the end of the rest at `endsAt` (epoch ms), replacing any earlier alert. */
export function scheduleRestAlert(endsAt: number): Promise<void> {
  if (!canScheduleRestAlert()) return Promise.resolve()
  return enqueue(async () => {
    await clear()
    // iOS refuses a time that has passed, which the wait above can cause.
    if (endsAt <= Date.now()) return
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    // Asks for permission itself the first time, and rejects if it is refused.
    await LocalNotifications.schedule({
      notifications: [{
        id: ALERT_ID,
        title: 'Rest Complete',
        body: 'Time to get back to work 💪',
        schedule: { at: new Date(endsAt) },
        // iOS stays silent when `sound` is missing.
        sound: 'default',
        // With the app open, the countdown and its beep already say it.
        foreground: false,
        actionTypeId: ACTION_TYPE,
      }],
    })
  })
}

/** Withdraw the alert, and clear it from the lock screen if it was already shown. */
export function cancelRestAlert(): Promise<void> {
  if (!canScheduleRestAlert()) return Promise.resolve()
  return enqueue(clear)
}

/**
 * Put "Rest Again" and "Log Set" on the alert and report the first one.
 * "Log Set" only opens the app, which every tap does. The plugin holds a tap
 * that launched the app until this listener exists.
 */
export function listenForRestAlertActions(onRestAgain: () => void): () => void {
  if (!canScheduleRestAlert()) return () => {}
  let remove: (() => void) | null = null
  let stopped = false
  void enqueue(async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.registerActionTypes({
      types: [{
        id: ACTION_TYPE,
        actions: [
          { id: REST_AGAIN_ACTION, title: 'Rest Again', foreground: true },
          { id: 'log-set', title: 'Log Set', foreground: true },
        ],
      }],
    })
    const handle = await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      if (event.notification.id === ALERT_ID && event.actionId === REST_AGAIN_ACTION) onRestAgain()
    })
    remove = () => void handle.remove()
    if (stopped) remove()
  })
  return () => {
    stopped = true
    remove?.()
  }
}
