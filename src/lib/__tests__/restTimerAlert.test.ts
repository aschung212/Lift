import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const native = vi.hoisted(() => ({ isNative: true, hasPlugin: true }))
const plugin = vi.hoisted(() => ({
  schedule: vi.fn(),
  cancel: vi.fn(),
  removeDeliveredNotificationsById: vi.fn(),
  registerActionTypes: vi.fn(),
  addListener: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => native.isNative,
    isPluginAvailable: (name: string) => name === 'LocalNotifications' && native.hasPlugin,
  },
}))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }))

const { scheduleRestAlert, cancelRestAlert, listenForRestAlertActions } = await import('../restTimerAlert')

const NOW = new Date('2026-12-26T18:00:00Z').getTime()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  native.isNative = true
  native.hasPlugin = true
  for (const fn of Object.values(plugin)) fn.mockReset().mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

describe('native rest-complete alert', () => {
  it('hands iOS the time the rest ends, with a sound, and hidden while the app is open', async () => {
    await scheduleRestAlert(NOW + 90_000)
    expect(plugin.schedule).toHaveBeenCalledTimes(1)
    const [alert] = plugin.schedule.mock.calls[0][0].notifications
    expect(alert.schedule.at.getTime()).toBe(NOW + 90_000)
    expect(alert.sound).toBeTruthy()
    expect(alert.foreground).toBe(false)
  })

  it('withdraws the same alert it scheduled, delivered or not', async () => {
    await scheduleRestAlert(NOW + 90_000)
    const { id } = plugin.schedule.mock.calls[0][0].notifications[0]
    plugin.cancel.mockClear()
    plugin.removeDeliveredNotificationsById.mockClear()
    await cancelRestAlert()
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id }] })
    expect(plugin.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [id] })
  })

  it('keeps start-then-pause in order, so the pause wins', async () => {
    const order: string[] = []
    plugin.schedule.mockImplementation(async () => { await Promise.resolve(); order.push('schedule') })
    plugin.cancel.mockImplementation(async () => { order.push('cancel') })
    void scheduleRestAlert(NOW + 90_000)
    await cancelRestAlert()
    expect(order).toEqual(['cancel', 'schedule', 'cancel'])
  })

  it('does not schedule a time that has already passed', async () => {
    await scheduleRestAlert(NOW - 1)
    expect(plugin.schedule).not.toHaveBeenCalled()
  })

  it('carries on after iOS refuses permission', async () => {
    plugin.schedule.mockRejectedValueOnce(new Error('denied'))
    await scheduleRestAlert(NOW + 90_000)
    await scheduleRestAlert(NOW + 60_000)
    expect(plugin.schedule).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['on the web', () => { native.isNative = false }],
    ['in a shell without the plugin', () => { native.hasPlugin = false }],
  ])('does nothing %s', async (_where, arrange) => {
    arrange()
    await scheduleRestAlert(NOW + 90_000)
    await cancelRestAlert()
    listenForRestAlertActions(vi.fn())()
    for (const fn of Object.values(plugin)) expect(fn).not.toHaveBeenCalled()
  })

  it('starts another rest from the "Rest Again" button and from nothing else', async () => {
    const remove = vi.fn()
    plugin.addListener.mockResolvedValue({ remove })
    const onRestAgain = vi.fn()
    const stop = listenForRestAlertActions(onRestAgain)
    await cancelRestAlert() // lets the queued registration finish

    await scheduleRestAlert(NOW + 90_000)
    const alert = plugin.schedule.mock.calls[0][0].notifications[0]
    const [type] = plugin.registerActionTypes.mock.calls[0][0].types
    expect(type.id).toBe(alert.actionTypeId)

    const tap = plugin.addListener.mock.calls[0][1]
    tap({ actionId: 'tap', notification: alert })
    tap({ actionId: 'log-set', notification: alert })
    expect(onRestAgain).not.toHaveBeenCalled()
    tap({ actionId: type.actions[0].id, notification: alert })
    expect(onRestAgain).toHaveBeenCalledTimes(1)

    stop()
    expect(remove).toHaveBeenCalled()
  })
})
