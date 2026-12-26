import { test, expect, type Page } from '@playwright/test'

// #1656: a set logged while localStorage is full reaches only the IndexedDB
// backup. This covers the launch wiring in App.vue that brings it back, which
// no unit test mounts, against the browser's real storage limit.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('e2e-boots', String(Number(sessionStorage.getItem('e2e-boots')) + 1))
    // Refused writes throw on the later launches, when storage is full. The
    // values are already there by then.
    try {
      localStorage.setItem('onboarding-complete', 'true')
      localStorage.setItem('rest-timer', 'off')
      localStorage.setItem('fresh-start', 'true')
    } catch { /* full */ }
  })
})

async function signInDev(page: Page): Promise<void> {
  await page.locator('.authDevBtn').click({ timeout: 10000 })
  await expect(page.getByRole('heading', { name: 'Workouts', level: 1 })).toBeVisible({ timeout: 10000 })
}

async function logSetInModal(page: Page, weight: string, reps: string): Promise<void> {
  await expect(page.locator('#log-modal-title')).toBeVisible()
  await page.fill('[aria-label="Weight"]', weight)
  await page.fill('[aria-label="Reps"]', reps)
  await page.locator('.repMaxBtnCalc').click()
  await page.locator('.repMaxBtnClose').click()
}

async function expectSetCount(page: Page, name: string, count: number): Promise<void> {
  await page.locator('.wtExerciseRow').filter({ hasText: name }).click()
  await expect(page.locator('.wtDetailTitle')).toHaveText(name)
  await expect(page.locator('.wtSetRow')).toHaveCount(count)
  await page.keyboard.press('Escape')
}

/** Use up every remaining character of localStorage. */
async function fillStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    let filler = ''
    for (let size = 4 * 1024 * 1024; size >= 1; size = Math.floor(size / 2)) {
      for (;;) {
        try {
          localStorage.setItem('e2e-filler', filler + 'x'.repeat(size))
          filler += 'x'.repeat(size)
        } catch { break }
      }
    }
  })
}

async function storedSetCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const exercises = JSON.parse(localStorage.getItem('workout-exercises') ?? '[]') as { sets: unknown[] }[]
    return exercises.reduce((total, exercise) => total + exercise.sets.length, 0)
  })
}

test('a set logged while storage is full survives relaunches, full or not', async ({ page }) => {
  await page.goto('/')
  await signInDev(page)
  await page.locator('.wtFreshStartCta').click()
  await page.fill('input[placeholder="e.g. Bench Press"]', 'Squat')
  await logSetInModal(page, '225', '5')
  await expect(page.locator('.wtExerciseName', { hasText: 'Squat' })).toBeVisible()

  await fillStorage(page)
  await page.locator('.wtExerciseLogBtnCircle').click()
  await logSetInModal(page, '235', '5')
  await expectSetCount(page, 'Squat', 2)
  // The premise: localStorage really did refuse the second set.
  expect(await storedSetCount(page)).toBe(1)
  await page.locator('.storageFullBanner button').click()
  await expect(page.getByRole('heading', { name: 'Data & Privacy' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // Still full: nowhere to restore to, so the app must run from the backup.
  await page.reload()
  await signInDev(page)
  await expectSetCount(page, 'Squat', 2)
  expect(await storedSetCount(page)).toBe(1)

  // Room again: localStorage catches up, and the app reloads itself once to
  // hydrate from it. That is the fourth page load.
  await page.evaluate(() => localStorage.removeItem('e2e-filler'))
  await page.reload()
  await page.waitForFunction(() => sessionStorage.getItem('e2e-boots') === '4' && document.readyState === 'complete')
  expect(await storedSetCount(page)).toBe(2)
  await signInDev(page)
  await expectSetCount(page, 'Squat', 2)
  await expect(page.locator('.storageFullBanner')).toHaveCount(0)
})
