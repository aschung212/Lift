#!/usr/bin/env node
/**
 * Text contrast as drawn, on the main screens in every theme, light and dark.
 *
 * `themeContrast.test.ts` checks the palette. This sees what the palette test
 * cannot: opacity, layering, and a color used on a surface it was not meant for.
 *
 *   npm run eval:contrast
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { buildApp, launch, openAsGuest, serve, workouts } from './browser.mjs'

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const PARALLEL = 4

/** Read from the app's own list, so a new theme is swept without being added here. */
export function themeIds(source = readFileSync(new URL('../../src/lib/themes.ts', import.meta.url), 'utf8')) {
  const union = source.match(/export type ThemeId\s*=([^\n]*(?:\n\s*\|[^\n]*)*)/)
  const ids = [...(union?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map(m => m[1])
  if (ids.length === 0) throw new Error('No theme ids found in src/lib/themes.ts')
  return ids
}

async function sweep(browser, url, exercises, theme, mode) {
  const { context, page } = await openAsGuest(browser, {
    url, exercises, storage: { 'app-theme': theme, 'app-mode': mode }, reducedMotion: 'reduce',
  })
  const found = []
  await page.evaluate(axe)
  async function check(screen, within) {
    await page.waitForTimeout(400)
    const shown = await page.evaluate(() => `${document.documentElement.dataset.theme} ${document.documentElement.dataset.mode}`)
    if (shown !== `${theme} ${mode}`) throw new Error(`Wanted ${theme} ${mode}, the page shows ${shown}`)
    const failures = await page.evaluate(async within => {
      const { violations } = await window.axe.run(within ?? document, { runOnly: { type: 'rule', values: ['color-contrast'] } })
      return violations.flatMap(v => v.nodes.map(n => ({ target: n.target.join(' '), ratio: n.any[0].data.contrastRatio })))
    }, within)
    for (const { target, ratio } of failures) {
      // The last part of the selector names the kind of text; which row it is on does not matter.
      found.push({ place: `${screen}: ${target.split(' > ').pop().replace(/:nth-child\(\d+\)/g, '')}`, theme, mode, ratio })
    }
  }

  await check('Workouts')
  await page.locator('.wtExerciseLogBtnCircle').first().tap()
  await page.locator('#log-modal-title').waitFor()
  await check('Log sheet', '.logSetSheet')
  await page.locator('.repMaxBtnClose').tap()
  await page.locator('#log-modal-title').waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: 'Calendar' }).tap()
  await page.locator('.calCard').waitFor()
  await check('Calendar')
  await page.getByRole('tab', { name: 'Weight' }).tap()
  await page.locator('.bwCard').waitFor()
  await check('Weight')
  await page.locator('.settingsGearBtn').tap()
  await page.locator('.settingsOverlay').waitFor()
  await check('Settings', '.settingsOverlay')
  await context.close()
  return found
}

/** Failing places, worst first: how many theme variants, and the lowest ratio. */
export async function contrast(dir) {
  const variants = themeIds().flatMap(theme => ['light', 'dark'].map(mode => [theme, mode]))
  const exercises = workouts(400)
  const browser = await launch()
  const server = await serve(dir)
  const found = []
  try {
    const queue = [...variants]
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) found.push(...await sweep(browser, server.url, exercises, ...next))
    }))
  } finally {
    server.close()
    await browser.close()
  }
  const places = new Map()
  for (const { place, theme, mode, ratio } of found) {
    const p = places.get(place) ?? { place, variants: new Set(), lowest: Infinity }
    p.variants.add(`${theme} ${mode}`)
    p.lowest = Math.min(p.lowest, ratio)
    places.set(place, p)
  }
  return {
    variants: variants.length,
    places: [...places.values()]
      .map(p => ({ ...p, variants: [...p.variants].sort() }))
      .sort((a, b) => b.variants.length - a.variants.length || a.lowest - b.lowest),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = buildApp()
  try {
    const { variants, places } = await contrast(app.dir)
    console.log(`${places.length} places fail text contrast in at least one of ${variants} theme variants`)
    for (const p of places) {
      const where = p.variants.length === variants ? 'all' : p.variants.length > 4 ? p.variants.length : p.variants.join(', ')
      console.log(`  ${String(p.lowest).padEnd(5)} ${p.place}  (${where})`)
    }
  } finally {
    app.remove()
  }
}
