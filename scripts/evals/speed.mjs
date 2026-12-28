#!/usr/bin/env node
/**
 * Response time of the common actions with a long history, on a slowed
 * processor: tap to the next screen update, median of several runs.
 *
 *   npm run eval:speed                          this checkout
 *   npm run eval:speed -- --base <built app>    against another build, turn about
 *
 * Use it to compare versions. It is not an iPhone timing.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { buildApp, launch, openAsGuest, serve, workouts } from './browser.mjs'

const SIZES = [500, 5000]
const SLOWDOWN = 4
export const ACTIONS = ['openSheet', 'saveSet', 'openExercise', 'openCalendar']

const median = values => [...values].sort((a, b) => a - b)[values.length >> 1]

/** Longest interaction since the last call. Event Timing rounds to 8 ms. */
async function response(page) {
  await page.waitForTimeout(500)
  return page.evaluate(() => {
    const longest = Math.max(0, ...window.__taps)
    window.__taps = []
    return longest
  })
}

async function measure(browser, url, exercises) {
  const { context, page } = await openAsGuest(browser, { url, exercises })
  await page.evaluate(() => {
    window.__taps = []
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (e.interactionId) window.__taps.push(e.duration)
    }).observe({ type: 'event', durationThreshold: 16 })
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWDOWN })
  const times = {}

  await page.locator('.wtExerciseLogBtnCircle').first().tap()
  await page.locator('#log-modal-title').waitFor()
  times.openSheet = await response(page)
  await page.locator('.repMaxBtnCalc').tap()
  times.saveSet = await response(page)
  await page.locator('.repMaxBtnClose').tap()
  await page.locator('#log-modal-title').waitFor({ state: 'hidden' })
  await response(page)
  await page.locator('.wtExerciseRow').first().tap()
  await page.locator('.wtDetailTitle').waitFor()
  times.openExercise = await response(page)
  await page.keyboard.press('Escape')
  await page.locator('.wtDetailTitle').waitFor({ state: 'hidden' })
  await response(page)
  await page.getByRole('tab', { name: 'Calendar' }).tap()
  await page.locator('.calCard').waitFor()
  times.openCalendar = await response(page)
  await context.close()

  const missing = ACTIONS.filter(a => !times[a])
  if (missing.length) throw new Error(`No response recorded for ${missing.join(', ')}`)
  return times
}

/** Milliseconds by build, history size and action: `{ median, low, high }`. */
export async function speed(dirs, runs = 5) {
  const browser = await launch()
  const servers = await Promise.all(Object.entries(dirs).map(async ([name, dir]) => [name, await serve(dir)]))
  const results = {}
  try {
    for (const size of SIZES) {
      const exercises = workouts(size)
      const samples = {}
      for (let run = 0; run < runs; run++) {
        // Turn about, so a machine that slows down slows both builds.
        for (const [name, { url }] of servers) (samples[name] ??= []).push(await measure(browser, url, exercises))
      }
      for (const [name, taken] of Object.entries(samples)) {
        (results[name] ??= {})[size] = Object.fromEntries(ACTIONS.map(action => {
          const ms = taken.map(t => t[action])
          return [action, { median: median(ms), low: Math.min(...ms), high: Math.max(...ms) }]
        }))
      }
    }
  } finally {
    servers.forEach(([, server]) => server.close())
    await browser.close()
  }
  return results
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { base: { type: 'string' }, runs: { type: 'string', default: '5' } } })
  const app = buildApp()
  try {
    const results = await speed({ ...(values.base ? { base: values.base } : {}), current: app.dir }, Number(values.runs))
    for (const [name, sizes] of Object.entries(results)) {
      for (const [size, actions] of Object.entries(sizes)) {
        console.log(`${name}, ${size} sets: ` + ACTIONS.map(a => `${a} ${actions[a].median} ms (${actions[a].low}-${actions[a].high})`).join(', '))
      }
    }
  } finally {
    app.remove()
  }
}
