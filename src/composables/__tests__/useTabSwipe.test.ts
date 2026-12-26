import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { useTabSwipe } from '../useTabSwipe'

const WIDTH = 390
let scope: EffectScope
let root: HTMLElement
let clock = 0

function touch(type: string, x: number, y = 300, { on, fingers = 1, cancelable = true }: { on?: Element, fingers?: number, cancelable?: boolean } = {}) {
  const event = new Event(type, { bubbles: true, cancelable })
  Object.defineProperty(event, 'touches', { value: Array(type === 'touchend' ? 0 : fingers).fill({ clientX: x, clientY: y }) })
  Object.defineProperty(event, 'timeStamp', { value: clock })
  ;(on ?? root.querySelector('.content')!).dispatchEvent(event)
  return event
}

/** Drag in steps of `stepMs`, then let go. */
function swipe(from: number, to: number, { stepMs = 50, y = 300, toY = y, on }: { stepMs?: number, y?: number, toY?: number, on?: Element } = {}) {
  touch('touchstart', from, y, { on })
  for (let i = 1; i <= 10; i++) {
    clock += stepMs
    touch('touchmove', from + ((to - from) * i) / 10, y + ((toY - y) * i) / 10, { on })
  }
  touch('touchend', to, toY, { on })
}

async function setup(start = 'calendar') {
  const activeTab = ref(start)
  const tabs = ref(['workouts', 'calendar', 'weight'])
  const container = ref<HTMLElement | null>(null)
  const pill = document.createElement('div')
  const onSwipe = vi.fn((id: string) => { activeTab.value = id })
  scope = effectScope()
  scope.run(() => useTabSwipe({ container, indicator: ref(pill), tabs, activeTab, onSwipe }))
  // The shell mounts the content after the splash, so attach late like it does.
  container.value = root
  await nextTick()
  return { onSwipe, activeTab, tabs, pill, content: root.querySelector<HTMLElement>('.content')! }
}

beforeEach(() => {
  clock = 1000
  vi.stubGlobal('innerWidth', WIDTH)
  document.body.innerHTML = `<div id="root"><div class="content">
    <button>Row</button><input type="range"><input type="text">
    <div class="chart" style="touch-action: pan-y"></div>
    <div class="chips" style="overflow-x: auto"><button>Push</button></div>
    <div role="dialog"><p>Sheet</p></div>
  </div><div class="wtRestBar"></div></div>`
  root = document.getElementById('root')!
  Object.defineProperty(root, 'clientWidth', { value: WIDTH })
})

afterEach(() => {
  scope.stop()
  document.documentElement.classList.remove('modal-open')
  vi.unstubAllGlobals()
})

describe('useTabSwipe', () => {
  it('swiping left opens the next tab and swiping right the previous one', async () => {
    const { onSwipe, activeTab } = await setup()
    swipe(300, 120)
    expect(onSwipe).toHaveBeenLastCalledWith('weight')
    activeTab.value = 'calendar'
    swipe(100, 280)
    expect(onSwipe).toHaveBeenLastCalledWith('workouts')
  })

  it('moves the content and pill with the finger, but not the rest bar, and leaves no styles behind', async () => {
    const { content, pill } = await setup()
    touch('touchstart', 300)
    touch('touchmove', 290)
    expect(touch('touchmove', 200).defaultPrevented).toBe(true)
    expect(content.style.translate).toBe('-90px 0')
    expect(pill.style.translate).toMatch(/^[\d.]+px 0$/)
    expect(root.querySelector<HTMLElement>('.wtRestBar')!.style.translate).toBe('')
    touch('touchend', 200)
    expect(content.getAttribute('style') || '').toBe('')
    expect(pill.getAttribute('style') || '').toBe('')
  })

  it('a short slow drag springs back, a short flick switches', async () => {
    const { onSwipe } = await setup()
    swipe(300, 230)
    expect(onSwipe).not.toHaveBeenCalled()
    swipe(300, 230, { stepMs: 8 })
    expect(onSwipe).toHaveBeenCalledWith('weight')
  })

  it('flicking back before letting go calls the swipe off', async () => {
    const { onSwipe } = await setup()
    touch('touchstart', 300)
    for (const x of [280, 200, 120]) { clock += 50; touch('touchmove', x) }
    clock += 200
    for (const x of [130, 150, 170]) { clock += 16; touch('touchmove', x) }
    touch('touchend', 170)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('a vertical or diagonal drag stays a scroll, even if it turns sideways later', async () => {
    const { onSwipe } = await setup()
    swipe(300, 100, { toY: 480 })
    touch('touchstart', 300, 300)
    touch('touchmove', 300, 320)
    expect(touch('touchmove', 100, 320).defaultPrevented).toBe(false)
    touch('touchend', 100, 320)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('resists at the ends instead of wrapping around', async () => {
    const { onSwipe, content, pill } = await setup('weight')
    touch('touchstart', 350)
    touch('touchmove', 340)
    touch('touchmove', 140)
    expect(content.style.translate).toBe('-40px 0')
    expect(pill.style.translate).toBe('')
    touch('touchend', 140)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('skips a tab hidden in Settings', async () => {
    const { onSwipe, tabs, activeTab } = await setup('workouts')
    tabs.value = ['workouts', 'weight']
    swipe(300, 100)
    expect(onSwipe).toHaveBeenCalledWith('weight')
    expect(activeTab.value).toBe('weight')
  })

  it.each(['.chart', 'input[type=range]', 'input[type=text]', '[role=dialog] p'])('leaves a drag on %s alone', async (selector) => {
    const { onSwipe } = await setup()
    swipe(300, 100, { on: root.querySelector(selector)! })
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('leaves a row that scrolls sideways alone, but not one that fits', async () => {
    const { onSwipe } = await setup()
    const chips = root.querySelector<HTMLElement>('.chips')!
    const width = vi.spyOn(chips, 'scrollWidth', 'get').mockReturnValue(600)
    swipe(300, 100, { on: chips.firstElementChild! })
    expect(onSwipe).not.toHaveBeenCalled()
    width.mockReturnValue(0)
    swipe(300, 100, { on: chips.firstElementChild! })
    expect(onSwipe).toHaveBeenCalledWith('weight')
  })

  it('ignores the screen edges, a second finger, an open modal, a focused field and a zoomed page', async () => {
    const { onSwipe } = await setup()
    swipe(10, 250)
    swipe(385, 100)

    touch('touchstart', 300)
    touch('touchmove', 280)
    touch('touchstart', 280, 300, { fingers: 2 })
    touch('touchmove', 100, 300, { fingers: 2 })
    touch('touchend', 100)

    document.documentElement.classList.add('modal-open')
    swipe(300, 100)
    document.documentElement.classList.remove('modal-open')

    const field = root.querySelector<HTMLInputElement>('input[type=text]')!
    field.focus()
    swipe(300, 100)
    field.blur()

    vi.stubGlobal('visualViewport', { scale: 2 })
    swipe(300, 100)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('gives up when the browser is already scrolling, or takes the touch away', async () => {
    const { onSwipe, content } = await setup()
    touch('touchstart', 300)
    touch('touchmove', 200, 300, { cancelable: false })
    touch('touchend', 200)
    touch('touchstart', 300)
    touch('touchmove', 280)
    touch('touchmove', 100)
    touch('touchcancel', 100)
    expect(content.style.translate).toBe('')
    touch('touchend', 100)
    expect(onSwipe).not.toHaveBeenCalled()
  })

  it('a tab change from elsewhere mid-drag does not leave the old tab shifted', async () => {
    const { activeTab, content } = await setup()
    touch('touchstart', 300)
    touch('touchmove', 280)
    touch('touchmove', 200)
    activeTab.value = 'workouts'
    expect(content.style.translate).toBe('')
  })
})
