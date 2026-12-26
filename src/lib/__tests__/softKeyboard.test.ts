import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setupSoftKeyboard, KEYBOARD_FIT_CLASS } from '../softKeyboard'

/** Real layout is covered by e2e/ios-keyboard-flow.spec.ts. These are the decisions. */
let viewport: EventTarget & { height: number; offsetTop: number; scale: number }
let teardown: () => void
const root = document.documentElement

function touch(type: string, target: Element, y = 100): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { touches: type === 'touchend' ? [] : [{ clientX: 50, clientY: y }] })
  target.dispatchEvent(event)
  return event
}

function resizeTo(height: number, scale = 1) {
  Object.assign(viewport, { height, scale })
  viewport.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
  vi.stubGlobal('visualViewport', viewport)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  document.body.innerHTML = `
    <div class="repMaxOverlay"><div class="sheet"><p id="blank">text</p>
      <input id="text" type="text"><input id="search" type="search" enterkeyhint="search">
      <button id="btn"><span id="icon"></span></button></div></div>`
  teardown = setupSoftKeyboard()
})

afterEach(() => {
  teardown()
  vi.unstubAllGlobals()
  root.className = ''
})

const $ = (id: string) => document.getElementById(id) as HTMLElement

describe('fitting sheets to the keyboard', () => {
  it('publishes the visible area while the keyboard is up, and clears it after', () => {
    resizeTo(window.innerHeight - 336)
    expect(root.classList.contains(KEYBOARD_FIT_CLASS)).toBe(true)
    expect(root.style.getPropertyValue('--visible-height')).toBe(`${window.innerHeight - 336}px`)
    resizeTo(window.innerHeight)
    expect(root.classList.contains(KEYBOARD_FIT_CLASS)).toBe(false)
    expect(root.style.getPropertyValue('--visible-height')).toBe('')
  })

  it('ignores the accessory bar of a hardware keyboard', () => {
    resizeTo(window.innerHeight - 55)
    expect(root.classList.contains(KEYBOARD_FIT_CLASS)).toBe(false)
  })

  it('ignores pinch-zoom, which shrinks the visual viewport too', () => {
    resizeTo(window.innerHeight / 2, 2)
    expect(root.classList.contains(KEYBOARD_FIT_CLASS)).toBe(false)
  })
})

describe('dismissing the keyboard', () => {
  it('a tap on empty space dismisses it', () => {
    $('text').focus()
    touch('touchstart', $('blank'))
    touch('touchend', $('blank'))
    expect(document.activeElement).not.toBe($('text'))
  })

  it('a tap on a control does not, wherever inside it the finger lands', () => {
    $('text').focus()
    touch('touchstart', $('icon'))
    touch('touchend', $('icon'))
    expect(document.activeElement).toBe($('text'))
  })

  it('swallows a backdrop tap only while the keyboard is up', () => {
    const overlay = document.querySelector('.repMaxOverlay')!
    $('text').focus()
    touch('touchstart', overlay)
    expect(touch('touchend', overlay).defaultPrevented).toBe(true)
    touch('touchstart', overlay)
    expect(touch('touchend', overlay).defaultPrevented).toBe(false)
  })

  it.each([['search', false], ['text', true]])('dragging with a %s field focused keeps the keyboard: %s', (id, kept) => {
    $(id).focus()
    touch('touchstart', $('blank'), 300)
    touch('touchmove', $('blank'), 250)
    touch('touchend', $('blank'))
    expect(document.activeElement === $(id)).toBe(kept)
  })

  it.each([['search', false], ['text', true]])('Return in a %s field keeps the keyboard: %s', (id, kept) => {
    $(id).focus()
    for (const type of ['keydown', 'keyup']) {
      $(id).dispatchEvent(new KeyboardEvent(type, { key: 'Enter', bubbles: true }))
    }
    expect(document.activeElement === $(id)).toBe(kept)
  })
})
