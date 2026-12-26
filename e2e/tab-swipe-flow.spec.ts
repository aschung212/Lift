import { test, expect, type Page } from '@playwright/test'

/** Swiping between the main tabs, against the real layout of each tab. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('onboarding-complete', 'true')
    localStorage.setItem('rest-timer', 'off')
    const day = (ago: number) => new Date(Date.now() - ago * 864e5).toISOString()
    localStorage.setItem('workout-exercises', JSON.stringify([{
      id: 'ex-1', name: 'Bench Press', tags: ['Push'],
      sets: [{ id: 's-1', date: day(3), weight: 135, reps: 8, estimated1RM: 171 }],
    }]))
    localStorage.setItem('bodyweight-entries', JSON.stringify(
      [9, 6, 3].map(ago => ({ id: `bw-${ago}`, date: day(ago), weight: 180 + ago, updated_at: day(ago) })),
    ))
  })
  await page.goto('/')
  await page.locator('.authDevBtn').click()
  await expect(page.getByRole('heading', { name: 'Workouts', level: 1 })).toBeVisible()
})

/** Drag a finger from one point to another over whatever is really there. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.evaluate(async ([[x0, y0], [x1, y1]]) => {
    const target = document.elementFromPoint(x0, y0)!
    const send = (type: string, x: number, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      const point = { identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y }
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [point] })
      Object.defineProperty(event, 'changedTouches', { value: [point] })
      target.dispatchEvent(event)
    }
    send('touchstart', x0, y0)
    for (let i = 1; i <= 12; i++) {
      await new Promise(requestAnimationFrame)
      send('touchmove', x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12)
    }
    send('touchend', x1, y1)
  }, [from, to])
}

const expectTab = (page: Page, name: string) =>
  expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')

test('swipes through every tab and back, and stops at the ends', async ({ page }) => {
  const left = () => drag(page, [320, 600], [90, 610])
  const right = () => drag(page, [70, 600], [300, 590])
  await right()
  await expectTab(page, 'Workouts')
  await left()
  await expectTab(page, 'Calendar')
  await left()
  await expectTab(page, 'Weight')
  await left()
  await expectTab(page, 'Weight')
  await right()
  await right()
  await expectTab(page, 'Workouts')
  // Nothing is left shifted or faded by the drag.
  await expect(page.locator('.tabContent > [style*="translate"], .tabIndicator[style*="translate:"]')).toHaveCount(0)
})

test('scrubbing the weight chart and dragging inside the log sheet do not switch tabs', async ({ page }) => {
  await page.locator('.wtExerciseLogBtnCircle').first().tap()
  await expect(page.locator('#log-modal-title')).toBeVisible()
  await drag(page, [320, 500], [90, 500])
  await expectTab(page, 'Workouts')
  await page.keyboard.press('Escape')
  await expect(page.locator('#log-modal-title')).toBeHidden()

  await page.getByRole('tab', { name: 'Weight' }).tap()
  const chart = page.locator('.tabContent svg.wtGraphSvg').first()
  await chart.scrollIntoViewIfNeeded()
  const box = (await chart.boundingBox())!
  const y = box.y + box.height / 2
  await drag(page, [box.x + box.width * 0.3, y], [box.x + box.width * 0.9, y])
  await expectTab(page, 'Weight')
})
