#!/usr/bin/env node
/**
 * Every score in one table, beside the baseline it must not fall below.
 *
 *   npm run scorecard
 *   HISTORY=path/to/export.json npm run scorecard
 *
 * Exits 1 when a held score got worse. Response times are shown but never fail
 * the run, because they move by 20 ms or so between identical builds: compare
 * two builds with `npm run eval:speed -- --base <dir>` instead.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { buildApp, launch, openAsGuest, serve, workouts } from './browser.mjs'
import { contrast } from './contrast.mjs'
import { simplicity } from './simplicity.mjs'
import { ACTIONS, speed } from './speed.mjs'

const baseline = JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8'))
const rows = []
let worse = false

function held(name, value, base, { unit = '', higherIsBetter = false } = {}) {
  const bad = higherIsBetter ? value < base : value > base
  worse ||= bad
  rows.push([name, `${value}${unit}`, `${base}${unit}`, bad ? 'WORSE' : value === base ? '' : 'better'])
}
const shown = (name, value, base = '') => rows.push([name, value, base, ''])

function replayScores() {
  const dir = mkdtempSync(join(tmpdir(), 'replay-'))
  try {
    const out = join(dir, 'scores.json')
    execFileSync('npx', ['vitest', 'run', '--config', 'vitest.evals.config.js'], {
      env: { ...process.env, REPLAY_OUT: out }, stdio: ['ignore', 'ignore', 'inherit'],
    })
    return JSON.parse(readFileSync(out, 'utf8'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Scripts and styles fetched to reach the Workouts tab, compressed, in KB. */
async function firstDownload(dir) {
  const browser = await launch()
  const server = await serve(dir)
  try {
    const { page } = await openAsGuest(browser, { url: server.url, exercises: workouts(100) })
    const paths = await page.evaluate(() => performance.getEntriesByType('resource')
      .map(e => new URL(e.name)).filter(u => u.origin === location.origin && /^\/assets\/.*\.(js|css)$/.test(u.pathname))
      .map(u => u.pathname))
    return Math.round([...new Set(paths)].reduce((sum, p) => sum + gzipSync(readFileSync(join(dir, p))).length, 0) / 1024)
  } finally {
    server.close()
    await browser.close()
  }
}

const replayed = replayScores()
for (const [name, base] of Object.entries(baseline.invented)) {
  held(`One-tap rate, ${name}`, replayed[name].oneTap, base.oneTap, { unit: '%', higherIsBetter: true })
  held(`Session guess, ${name}`, replayed[name].sessionGuess, base.sessionGuess, { unit: '%', higherIsBetter: true })
}
for (const name of Object.keys(replayed).filter(n => !(n in baseline.invented))) {
  shown(`One-tap rate, ${name}`, `${replayed[name].oneTap}%`)
  shown(`Session guess, ${name}`, `${replayed[name].sessionGuess}%`)
}

// Shown, not held: a new feature is allowed to add code.
const { parts, branches, knotted } = simplicity()
for (const [name, value] of Object.entries({ parts, branches, knotted: knotted.length })) {
  shown(`Simplicity, ${name}`, String(value), String(baseline.simplicity[name]))
}

const app = buildApp()
try {
  held('First download', await firstDownload(app.dir), baseline.firstDownloadKB, { unit: ' KB' })
  held('Places failing text contrast', (await contrast(app.dir)).places.length, baseline.contrastPlaces)
  const { current } = await speed({ current: app.dir })
  for (const [size, actions] of Object.entries(current)) {
    for (const a of ACTIONS) shown(`${a}, ${size} sets`, `${actions[a].median} ms`)
  }
} finally {
  app.remove()
}

rows.unshift(['Score', 'Now', 'Baseline', ''])
const widths = [0, 1, 2].map(i => Math.max(...rows.map(r => r[i].length)))
for (const r of rows) console.log(r.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd())
process.exitCode = worse ? 1 : 0
