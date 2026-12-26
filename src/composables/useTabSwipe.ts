import { onScopeDispose, watch, type Ref } from 'vue'
import { isTextEntry } from '../lib/textEntry'

/** Travel before the finger's direction is read. Under iOS's own 10pt, so the
 *  swipe is claimed before the browser starts scrolling. */
const SLOP_PX = 8
/** A swipe must be this much more sideways than vertical, or it is a scroll. */
const SIDEWAYS_RATIO = 1.5
/** Safari and installed web apps use the screen edges for back and forward. */
const EDGE_PX = 24
/** Share of the content's width that switches tabs on a slow drag. */
const COMMIT_RATIO = 0.3
/** A flick switches on less travel than that. */
const FLICK_PX_PER_MS = 0.4
const FLICK_MIN_PX = 24
/** Movement older than this says nothing about the speed at release. */
const VELOCITY_WINDOW_MS = 100
/** How far the content gives when there is no tab on that side. */
const END_RESISTANCE = 0.2
/** The motion tokens in index.css, which the Web Animations API can't read.
 *  The pill's must match its own `transform` transition: both run at once when a
 *  tab switches, and different curves would make it step backwards first. */
const SETTLE_CONTENT: KeyframeAnimationOptions = { duration: 250, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
const SETTLE_PILL: KeyframeAnimationOptions = { duration: 250, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }

export interface TabSwipeOptions {
  /** The scrolling tab content. Mounted late (splash, sign-in), so it is watched. */
  container: Ref<HTMLElement | null>
  /** The pill behind the active tab-bar button. It follows the finger. */
  indicator: Ref<HTMLElement | null>
  /** Tab ids in tab-bar order. */
  tabs: Ref<readonly string[]>
  activeTab: Ref<string>
  onSwipe: (tabId: string) => void
}

/**
 * True when something under the finger already answers a sideways drag: a row
 * that scrolls sideways, a chart being scrubbed, a slider or text field, or a
 * sheet drawn over the tab.
 */
function ownsSidewaysDrag(target: EventTarget | null, container: HTMLElement): boolean {
  let el = target instanceof Element ? target : null
  if (el?.closest('input, textarea, select, [role="dialog"], [role="alertdialog"], .repMaxOverlay')) return true
  for (; el && el !== container; el = el.parentElement) {
    const { overflowX, touchAction } = getComputedStyle(el)
    // `pan-y` and `none` both say that the element handles sideways drags itself.
    if (touchAction === 'pan-y' || touchAction === 'none') return true
    if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth) return true
  }
  return false
}

/**
 * Swipe left or right on a tab's content to move to its neighbour. The content
 * and the tab-bar pill follow the finger; letting go past the threshold, or
 * flicking, switches, and anything less springs back. The tab bar stays the
 * primary control, so nothing is reachable only by swiping.
 */
export function useTabSwipe({ container, indicator, tabs, activeTab, onSwipe }: TabSwipeOptions): void {
  let phase: 'idle' | 'deciding' | 'dragging' = 'idle'
  let startX = 0
  let startY = 0
  let offset = 0
  let samples: { x: number, t: number }[] = []
  let dragged: HTMLElement[] = []

  function neighbour(dx: number): string | undefined {
    const index = tabs.value.indexOf(activeTab.value)
    return index < 0 ? undefined : tabs.value[index + (dx < 0 ? 1 : -1)]
  }

  function draw(dx: number) {
    const width = container.value?.clientWidth || 1
    const open = neighbour(dx) !== undefined
    offset = open ? dx : dx * END_RESISTANCE
    for (const el of dragged) {
      el.style.translate = `${offset}px 0`
      el.style.opacity = open ? String(1 - Math.min(Math.abs(dx) / width, 1) * 0.6) : ''
    }
    const pill = indicator.value
    // A tab's stride is the pill plus the 8px it is inset by (App.vue).
    if (pill) pill.style.translate = open ? `${-(dx / width) * (pill.offsetWidth + 8)}px 0` : ''
  }

  /** Drop every inline style, optionally animating back from where it was. */
  function release(settle: 'content' | 'pill' | 'none') {
    phase = 'idle'
    const animate = settle !== 'none' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const clear = (el: HTMLElement, timing: KeyframeAnimationOptions | null) => {
      const { translate, opacity } = el.style
      el.style.translate = ''
      el.style.opacity = ''
      if (animate && timing && translate) {
        el.animate?.([{ translate, opacity: opacity || '1' }, { translate: '0 0', opacity: '1' }], timing)
      }
    }
    for (const el of dragged) clear(el, settle === 'content' ? SETTLE_CONTENT : null)
    if (indicator.value) clear(indicator.value, SETTLE_PILL)
    dragged = []
    offset = 0
  }

  function onTouchStart(e: TouchEvent) {
    // Also covers a drag whose touchend never came, because its target was
    // re-rendered away. A second finger is a pinch, not a swipe.
    release(phase === 'dragging' ? 'content' : 'none')
    const root = container.value
    if (!root || e.touches.length !== 1) return
    const { clientX, clientY } = e.touches[0]
    if (clientX < EDGE_PX || clientX > window.innerWidth - EDGE_PX) return
    if (document.documentElement.classList.contains('modal-open')) return
    // With the keyboard up the tab bar is hidden, and a stray drag while typing
    // must not leave the field. While zoomed in, a sideways drag pans the page.
    if (isTextEntry(document.activeElement)) return
    if ((window.visualViewport?.scale ?? 1) > 1.01) return
    if (ownsSidewaysDrag(e.target, root)) return
    phase = 'deciding'
    startX = clientX
    startY = clientY
  }

  function onTouchMove(e: TouchEvent) {
    if (phase === 'idle') return
    const { clientX, clientY } = e.touches[0]
    if (phase === 'deciding') {
      const dx = Math.abs(clientX - startX)
      const dy = Math.abs(clientY - startY)
      if (dx < SLOP_PX && dy < SLOP_PX) return
      // Not cancelable means the browser is already scrolling with this touch.
      if (dx < dy * SIDEWAYS_RATIO || !e.cancelable) {
        phase = 'idle'
        return
      }
      phase = 'dragging'
      startX = clientX
      samples = []
      // The rest bar is fixed chrome over the tab, not part of its content.
      dragged = Array.from(container.value?.children ?? [])
        .filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('wtRestBar'))
    }
    // Keeps the page still, and the browser from turning the touch into a tap.
    if (e.cancelable) e.preventDefault()
    samples = samples.filter(s => e.timeStamp - s.t <= VELOCITY_WINDOW_MS)
    samples.push({ x: clientX, t: e.timeStamp })
    draw(clientX - startX)
  }

  function onTouchEnd(e: TouchEvent) {
    if (phase !== 'dragging') {
      phase = 'idle'
      return
    }
    const target = neighbour(offset)
    const first = samples.find(s => e.timeStamp - s.t <= VELOCITY_WINDOW_MS)
    const last = samples[samples.length - 1]
    const velocity = first ? (last.x - first.x) / Math.max(e.timeStamp - first.t, 1) : 0
    const distance = Math.abs(offset)
    const flick = velocity * Math.sign(offset)
    const far = distance > (container.value?.clientWidth ?? Infinity) * COMMIT_RATIO
    // Dragging back before letting go is how a swipe is called off.
    const commit = target !== undefined && offset !== 0 && flick > -FLICK_PX_PER_MS
      && (far || (flick > FLICK_PX_PER_MS && distance > FLICK_MIN_PX))
    release(commit ? 'pill' : 'content')
    if (commit) onSwipe(target)
  }

  // iOS takes the touch away for a system gesture, a call or an alert.
  function onTouchCancel() {
    release(phase === 'dragging' ? 'content' : 'none')
  }

  function unbind(el: HTMLElement) {
    el.removeEventListener('touchstart', onTouchStart)
    el.removeEventListener('touchmove', onTouchMove)
    el.removeEventListener('touchend', onTouchEnd)
    el.removeEventListener('touchcancel', onTouchCancel)
  }

  watch(container, (el, previous) => {
    if (previous) unbind(previous)
    if (!el) return
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    // Not passive: claiming the swipe means cancelling the browser's own pan.
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
  }, { immediate: true, flush: 'post' })

  // A tab changed from elsewhere (a notification, a deep link) mid-drag keeps its
  // DOM in KeepAlive, so it must not be put away with the drag still on it.
  watch(activeTab, () => release('none'), { flush: 'sync' })

  onScopeDispose(() => { if (container.value) unbind(container.value) })
}
