/** Scroll to the top, smoothly unless the user asked for less motion. */
export function scrollToTop(el: HTMLElement): void {
  if (el.scrollTop <= 0) return
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' })
}

/**
 * What a tap on the iOS status bar should scroll. iOS only does this by itself
 * for the page's main scroll view, and Logbook scrolls inside containers, so the
 * gesture did nothing in the native app.
 */
export function frontmostScroller(): HTMLElement | null {
  const inSheet = Array.from(document.querySelectorAll<HTMLElement>(
    '.settingsScrollBody, .wtDetailBody, .repMaxModal, .themeStatsSheet, .legalBody',
  )).filter(el => el.scrollHeight > el.clientHeight)
  if (inSheet.length > 0) return inSheet[inSheet.length - 1]
  if (document.documentElement.classList.contains('modal-open')) return null
  return document.querySelector<HTMLElement>('.tabContent')
}
