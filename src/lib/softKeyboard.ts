/**
 * The one owner of how Logbook behaves around the iOS software keyboard.
 *
 * iOS Safari and an installed PWA do NOT resize the page when the keyboard
 * opens. They lay it over the bottom of the page and shrink only the VISUAL
 * viewport, so anything pinned to the bottom of a `position: fixed` sheet (the
 * log sheet's Save bar) sits underneath the keys. Nor do they dismiss the
 * keyboard the way a native screen does. The numeric pads have no Return key,
 * so without the behaviors below the only way out is the accessory bar.
 *
 * In the native shell `Keyboard.resize: 'native'` shrinks the WebView itself, so
 * the two viewports always agree and the fitting half of this module is inert.
 */
import { isTextEntry, isTouchPrimary } from './textEntry'

/** On <html> while a keyboard covers part of the page. index.css fits sheets to it. */
export const KEYBOARD_FIT_CLASS = 'keyboard-fit'

/**
 * Smallest covered height that counts as a keyboard. The accessory bar shown
 * for a hardware keyboard is about 55px and the shortest software keyboard is
 * over 200px.
 */
const MIN_KEYBOARD_HEIGHT = 120

/** Finger travel, in px, beyond which a touch is a scroll rather than a tap. */
const TAP_SLOP = 10

/** Gap left between a revealed field and the edge of its scroller. */
const REVEAL_GAP = 12

/** Controls whose own tap must win: tapping one never dismisses the keyboard. */
const INTERACTIVE = [
  'a[href]', 'button', 'input', 'select', 'textarea', 'label', 'summary',
  '[role="button"]', '[role="tab"]', '[role="switch"]', '[role="option"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** Full-screen layers that close their sheet when tapped. */
const BACKDROP = '.repMaxOverlay, .settingsOverlay, .confirmOverlay'

function focusedTextEntry(): HTMLElement | null {
  const el = document.activeElement
  return isTextEntry(el) ? el : null
}

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return null
}

/**
 * Bring `field` fully inside its OWN scroller. Not `scrollIntoView()`, which
 * also scrolls every ancestor, including the page itself. A page that scrolls
 * under a fixed sheet is how taps come to land a row low (#830).
 */
export function revealField(field: HTMLElement): void {
  const scroller = scrollerOf(field)
  if (!scroller) return
  // The card around the field (its label and steppers) is what should be seen.
  const box = (field.closest<HTMLElement>('.logSetField, label') ?? field).getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  // A sticky action bar covers the bottom of the scroller by exactly this much.
  const covered = parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0
  const bottom = view.bottom - covered - REVEAL_GAP
  if (box.bottom > bottom) scroller.scrollTop += Math.min(box.bottom - bottom, box.top - view.top - REVEAL_GAP)
  else if (box.top < view.top + REVEAL_GAP) scroller.scrollTop -= view.top + REVEAL_GAP - box.top
}

function trackVisualViewport(): () => void {
  const vv = window.visualViewport
  if (!vv) return () => {}
  const root = document.documentElement
  let lastHeight = vv.height

  function fit(): void {
    // Pinch-zoom shrinks the visual viewport too, and must stay usable (LIFT-1376).
    const zoomed = Math.abs(vv!.scale - 1) > 0.01
    const open = !zoomed && window.innerHeight - vv!.height > MIN_KEYBOARD_HEIGHT
    if (open) {
      root.style.setProperty('--visible-top', `${vv!.offsetTop}px`)
      root.style.setProperty('--visible-height', `${vv!.height}px`)
      root.classList.add(KEYBOARD_FIT_CLASS)
    } else if (root.classList.contains(KEYBOARD_FIT_CLASS)) {
      root.classList.remove(KEYBOARD_FIT_CLASS)
      root.style.removeProperty('--visible-top')
      root.style.removeProperty('--visible-height')
      // iOS can leave the page panned after the keyboard goes, which shifts
      // every fixed layer until the next scroll. The page itself never scrolls.
      if (!zoomed && (window.scrollY || window.scrollX)) window.scrollTo(0, 0)
    }
  }

  function onResize(): void {
    fit()
    // Only when room was LOST. Safari's toolbar resizes the viewport as the
    // user scrolls, and answering that would fight the scroll.
    const shrank = vv!.height < lastHeight - MIN_KEYBOARD_HEIGHT / 2
    lastHeight = vv!.height
    const field = focusedTextEntry()
    if (shrank && field) requestAnimationFrame(() => revealField(field))
  }

  vv.addEventListener('resize', onResize)
  vv.addEventListener('scroll', fit)
  return () => {
    vv.removeEventListener('resize', onResize)
    vv.removeEventListener('scroll', fit)
  }
}

/**
 * The three ways a native screen puts the keyboard away: tap empty space, drag
 * a list of search results, press Return on a field that says "done".
 */
function dismissLikeNative(): () => void {
  let startX = 0
  let startY = 0
  let moved = false
  let field: HTMLElement | null = null

  function onStart(e: TouchEvent): void {
    field = e.touches.length === 1 ? focusedTextEntry() : null
    if (!field) return
    startX = e.touches[0].clientX
    startY = e.touches[0].clientY
    moved = false
  }

  function onMove(e: TouchEvent): void {
    if (!field || moved) return
    const dy = Math.abs(e.touches[0].clientY - startY)
    const dx = Math.abs(e.touches[0].clientX - startX)
    if (Math.max(dx, dy) <= TAP_SLOP) return
    moved = true
    // Search only: the results are what the drag is reaching for. In a form the
    // user is scrolling between fields and wants the keyboard to stay.
    if (dy > dx && (field as HTMLInputElement).type === 'search' && !field.contains(e.target as Node)) {
      field.blur()
    }
  }

  function onEnd(e: TouchEvent): void {
    const active = field
    field = null
    if (!active || moved || document.activeElement !== active) return
    const target = e.target
    if (!(target instanceof Element) || target.closest(INTERACTIVE)) return
    // With the keyboard up, the first tap outside a sheet only puts the keyboard
    // away. Letting it through would also close the sheet and throw out a
    // half-typed set. Cancelling the touch is what stops the click.
    if (target.matches(BACKDROP) && e.cancelable) e.preventDefault()
    active.blur()
  }

  function onCancel(): void { field = null }

  // Return is handled on keyup, after the field's own Enter handler has run, and
  // only for a key that went down in the same field.
  let enterField: EventTarget | null = null
  function onKeydown(e: KeyboardEvent): void {
    enterField = e.key === 'Enter' && !e.isComposing && !e.defaultPrevented ? e.target : null
  }
  function onKeyup(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || e.target !== enterField || !isTouchPrimary()) return
    enterField = null
    const el = e.target
    if (isTextEntry(el) && /^(done|search)$/.test(el.getAttribute('enterkeyhint') ?? '')) el.blur()
  }

  document.addEventListener('touchstart', onStart, { passive: true, capture: true })
  document.addEventListener('touchmove', onMove, { passive: true, capture: true })
  document.addEventListener('touchend', onEnd, { passive: false, capture: true })
  document.addEventListener('touchcancel', onCancel, { passive: true, capture: true })
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('keyup', onKeyup)
  return () => {
    document.removeEventListener('touchstart', onStart, { capture: true })
    document.removeEventListener('touchmove', onMove, { capture: true })
    document.removeEventListener('touchend', onEnd, { capture: true })
    document.removeEventListener('touchcancel', onCancel, { capture: true })
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('keyup', onKeyup)
  }
}

/** Install once, from App.vue. Returns a teardown. */
export function setupSoftKeyboard(): () => void {
  const stopTracking = trackVisualViewport()
  const stopDismissing = dismissLikeNative()
  return () => {
    stopTracking()
    stopDismissing()
  }
}
