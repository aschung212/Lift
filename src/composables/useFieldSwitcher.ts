import type { Ref } from 'vue'
import { revealField } from '../lib/softKeyboard'
import { isTouchPrimary } from '../lib/textEntry'

/**
 * True when something else is painted over the middle of `el`, or it is scrolled
 * out of view. This is the test WebKit itself applies (see below).
 */
function isCovered(el: HTMLElement): boolean {
  const { left, top, width, height } = el.getBoundingClientRect()
  if (!width || !height) return false
  return document.elementFromPoint(left + width / 2, top + height / 2) !== el
}

/**
 * Keeps the ▲ ▼ arrows above the iOS keyboard working between two fields that
 * sit side by side.
 *
 * iOS enables an arrow only if the field it leads to is uncovered, and it
 * decides ONCE, at the moment the current field takes focus. So a neighbour that
 * was behind the sticky Save bar just then leaves the arrow gray for as long as
 * the keyboard is up, even after it has scrolled into plain sight. Two rules
 * follow: content that grows above the row may not push it under the bar, and a
 * field that takes focus while its neighbour is covered must take it again once
 * the neighbour is not.
 */
export function useFieldSwitcher(
  row: Ref<HTMLElement | null>,
  first: Ref<HTMLInputElement | null>,
  second: Ref<HTMLInputElement | null>,
) {
  let switching = false
  let lastTop: number | null = null

  function focusedField(): HTMLInputElement | null {
    const active = document.activeElement
    return [first.value, second.value].find(el => el !== null && el === active) ?? null
  }

  /** Bind to the row's `focusin` and `click`. */
  function ensureSwitchable(): void {
    if (switching || !isTouchPrimary()) return
    const field = focusedField()
    const other = field === first.value ? second.value : first.value
    if (!field || !other || !isCovered(other)) return
    revealField(field)
    // Focus never leaves a text field, so the keyboard stays up.
    switching = true
    other.focus({ preventScroll: true })
    field.focus({ preventScroll: true })
    switching = false
  }

  /**
   * Bind to the row's `@vue:updated`, not to the component's `onUpdated`: the
   * sheet renders inside a <Transition>, whose updates never reach the latter.
   * Acts only when the row itself MOVED, since answering every render would
   * fight the user's own scrolling. `offsetTop` does not change with scroll.
   */
  function keepRowClear(): void {
    const top = row.value?.offsetTop ?? null
    if (top === lastTop) return
    lastTop = top
    const field = focusedField()
    if (field) revealField(field)
  }
  return {
    ensureSwitchable,
    keepRowClear,
    /** True while focus is being handed over and back, which is not the user's doing. */
    isSwitching: () => switching,
  }
}
