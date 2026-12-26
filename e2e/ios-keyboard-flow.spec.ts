import { test, expect, type Page } from '@playwright/test'

/**
 * The iOS software keyboard. No desktop engine has one, so `openKeyboard` models
 * what iOS does when it appears: the page keeps its size and only
 * `visualViewport` shrinks. Everything measured below is real layout.
 */
const SCREEN = { width: 390, height: 844 }
const KEYBOARD_HEIGHT = 336

test.use({ viewport: SCREEN, hasTouch: true, isMobile: true })

declare global {
  interface Window { __keyboard: (height: number, panned?: number) => void }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('onboarding-complete', 'true')
    localStorage.setItem('rest-timer', 'off')
    const names = ['Bench Press', 'Squat', 'Deadlift', 'Row', 'Overhead Press', 'Curl', 'Dip', 'Lunge', 'Leg Press', 'Pulldown', 'Shrug', 'Calf Raise', 'Face Pull', 'Fly']
    if (!localStorage.getItem('workout-exercises')) {
      localStorage.setItem('workout-exercises', JSON.stringify(names.map((name, i) => ({
        id: `ex-${i}`, name, tags: [],
        sets: [{ id: `s-${i}`, date: new Date(Date.now() - 3 * 864e5).toISOString(), weight: 135, reps: 8, estimated1RM: 171 }],
      }))))
    }
    const viewport = Object.assign(new EventTarget(), {
      width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1,
    })
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
    window.__keyboard = (height, panned = 0) => {
      viewport.height = innerHeight - height
      viewport.offsetTop = panned
      viewport.dispatchEvent(new Event('resize'))
    }
  })
  await page.goto('/')
  await page.locator('.authDevBtn').click()
  await expect(page.getByRole('heading', { name: 'Workouts', level: 1 })).toBeVisible()
})

const openKeyboard = (page: Page, panned = 0) =>
  page.evaluate(([h, p]) => window.__keyboard(h, p), [KEYBOARD_HEIGHT, panned])

async function openLogSheet(page: Page) {
  await page.locator('.wtExerciseLogBtnCircle').first().tap()
  await expect(page.locator('#log-modal-title')).toBeVisible()
  // Let the entrance animation finish, so boxes are measured at rest.
  await page.locator('.logSetSheet').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
}

for (const panned of [0, 120]) {
  test(`Save and the focused field both stay above the keyboard (page panned ${panned}px)`, async ({ page }) => {
    await openLogSheet(page)
    const field = page.locator('input[aria-label="Weight"]')
    await field.tap()
    await openKeyboard(page, panned)

    const keyboardTop = SCREEN.height - KEYBOARD_HEIGHT + panned
    const save = page.locator('.logSetSheet .repMaxBtnCalc')
    await expect.poll(async () => {
      const box = (await save.boundingBox())!
      return box.y + box.height
    }).toBeLessThanOrEqual(keyboardTop)
    const saveTop = (await page.locator('.logSetSheet .repMaxActions').boundingBox())!.y
    await expect.poll(async () => {
      const box = (await field.boundingBox())!
      return box.y + box.height
    }).toBeLessThanOrEqual(saveTop)
    expect((await field.boundingBox())!.y).toBeGreaterThanOrEqual(panned)
  })
}

test('the sheet gets its full height back when the keyboard closes', async ({ page }) => {
  await openLogSheet(page)
  const sheet = page.locator('.logSetSheet')
  const before = await sheet.boundingBox()
  await page.locator('input[aria-label="Weight"]').tap()
  await openKeyboard(page)
  expect((await sheet.boundingBox())!.height).toBeLessThan(before!.height)
  await page.evaluate(() => window.__keyboard(0))
  expect(await sheet.boundingBox()).toEqual(before)
})

test('the first tap outside the sheet only closes the keyboard, so a typed set survives', async ({ page }) => {
  await openLogSheet(page)
  const field = page.locator('input[aria-label="Weight"]')
  await field.tap()
  await field.fill('185')

  await page.touchscreen.tap(195, 40)
  await expect(field).not.toBeFocused()
  await expect(field).toHaveValue('185')

  await page.touchscreen.tap(195, 40)
  await expect(page.locator('#log-modal-title')).toBeHidden()
})

test('closing a sheet opened from search results does not bring the keyboard back', async ({ page }) => {
  const search = page.locator('.wtSearchInput')
  await search.tap()
  await search.fill('Squat')
  // iOS leaves focus in the field when a button is tapped; desktop engines move it.
  await page.locator('.wtExerciseLogBtnCircle').first().evaluate((el: HTMLElement) => el.click())
  await expect(page.locator('#log-modal-title')).toBeVisible()
  await page.locator('.logSetSheet .repMaxBtnClose').tap()
  await expect(page.locator('#log-modal-title')).toBeHidden()
  await expect(search).not.toBeFocused()
  await expect(search).toHaveValue('Squat')
})

test('tapping the active tab returns the list to the top', async ({ page }) => {
  const list = page.locator('.tabContent')
  await list.evaluate(el => { el.scrollTop = 400 })
  expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(100)
  await page.getByRole('tab', { name: 'Workouts' }).tap()
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0)
})

test('Escape on the delete dialog closes only that dialog, and nothing raises the keyboard', async ({ page }) => {
  await page.locator('.settingsGearBtn').tap()
  await page.locator('[data-settings-page="account"]').tap()
  await page.locator('.settingsDeleteAccount').tap()
  const dialog = page.locator('.deleteConfirmSheet')
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator('.settingsSheet')).toBeVisible()
})
