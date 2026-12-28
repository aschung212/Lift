/**
 * What the speed and contrast evals share: a production build to open, served
 * from its own directory, and a guest with generated workouts in it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { chromium } from '@playwright/test'

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}

/** Build the app with a backend that is never reached, so guest mode is on offer. */
export function buildApp() {
  const outDir = mkdtempSync(join(tmpdir(), 'logbook-eval-'))
  execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
    env: { ...process.env, VITE_SUPABASE_URL: 'http://127.0.0.1:9', VITE_SUPABASE_ANON_KEY: 'eval' },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  return { dir: outDir, remove: () => rmSync(outDir, { recursive: true, force: true }) }
}

/** `vite preview` allows one server per project, so two builds could not be compared with it. */
export async function serve(dir) {
  const root = resolve(dir)
  if (!existsSync(join(root, 'index.html'))) throw new Error(`No build in ${dir}`)
  const server = createServer((req, res) => {
    const path = resolve(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
    const inside = path.startsWith(root + sep) && existsSync(path) && statSync(path).isFile()
    if (!inside && extname(path)) return res.writeHead(404).end()
    const file = inside ? path : join(root, 'index.html')
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(readFileSync(file))
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}

/** Set EVAL_CHROMIUM to use a browser other than the one Playwright installed. */
export const launch = () => chromium.launch({ executablePath: process.env.EVAL_CHROMIUM || undefined })

const EXERCISES = [
  ['Bench Press', ['Push', 'Chest']], ['Incline Press', ['Push', 'Chest']], ['Overhead Press', ['Push', 'Shoulders']], ['Pushdown', ['Push', 'Arms']],
  ['Row', ['Pull', 'Back']], ['Pulldown', ['Pull', 'Back']], ['Face Pull', ['Pull', 'Shoulders']], ['Curl', ['Pull', 'Arms']],
  ['Squat', ['Legs']], ['Leg Press', ['Legs']], ['Leg Curl', ['Legs']], ['Calf Raise', ['Legs']],
]

/** Push, pull, legs every other day, ending the day before yesterday. */
export function workouts(count) {
  const exercises = EXERCISES.map(([name, tags], i) => ({ id: `ex-${i}`, name, tags, sets: [] }))
  for (let made = 0, session = 0; made < count; session++) {
    const day = new Date(Date.now() - (2 + session * 2) * 864e5)
    for (let slot = 0; slot < 16 && made < count; slot++, made++) {
      day.setHours(18, slot * 3, 0, 0)
      const lift = slot >> 2
      const weight = 100 + lift * 10 + Math.max(0, 60 - (session >> 2) * 5)
      const reps = slot % 4 === 3 ? 7 : 8
      // Sessions are made newest first, so each day is prepended below.
      const sets = exercises[(session % 3) * 4 + lift].sets
      ;(sets[session] ??= []).push({
        id: `s-${made}`, date: day.toISOString(), createdAt: day.toISOString(), weight, reps,
        estimated1RM: Math.round(weight * (1 + reps / 30)),
      })
    }
  }
  return exercises.map(ex => ({ ...ex, sets: ex.sets.filter(Boolean).reverse().flat() }))
}

/** A phone-sized page signed in as a guest who has these workouts. */
export async function openAsGuest(browser, { url, exercises, storage = {}, ...options }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', ...options,
  })
  await context.addInitScript(entries => {
    for (const [key, value] of entries) if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
  }, Object.entries({
    'onboarding-complete': 'true', 'guest-mode': 'true', 'rest-timer': 'off',
    'workout-exercises': JSON.stringify(exercises), ...storage,
  }))
  const page = await context.newPage()
  await page.goto(url)
  await page.locator('.wtExerciseLogBtnCircle').first().waitFor()
  return { context, page }
}
