/** Input types that never raise a software keyboard. */
const NO_KEYBOARD_TYPES = new Set([
  'button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden',
  'image', 'month', 'radio', 'range', 'reset', 'submit', 'time', 'week',
])

/** True for an element that raises the software keyboard when it has focus. */
export function isTextEntry(el: unknown): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true
  return el instanceof HTMLInputElement && !NO_KEYBOARD_TYPES.has(el.type)
}

/**
 * True when a finger is the main pointer, so focusing a text field costs half
 * the screen. False on a desktop, where focus is free and keyboard users rely on
 * it being moved for them.
 */
export function isTouchPrimary(): boolean {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: none) and (pointer: coarse)').matches
}
