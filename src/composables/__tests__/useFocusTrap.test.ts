import { describe, it, expect, vi, afterEach } from 'vitest'
import { useFocusTrap } from '../useFocusTrap'

// Mock onUnmounted since we're not in a Vue component context
vi.mock('vue', async () => {
  const actual = await vi.importActual('vue')
  return { ...actual as object, onUnmounted: vi.fn() }
})

function createModal(innerHTML: string): HTMLElement {
  const el = document.createElement('div')
  el.innerHTML = innerHTML
  document.body.appendChild(el)
  return el
}

describe('useFocusTrap', () => {
  let modal: HTMLElement
  let deactivateFn: (() => void) | null = null

  afterEach(() => {
    deactivateFn?.()
    deactivateFn = null
    modal?.remove()
  })

  it('focuses the first focusable element on activate', () => {
    modal = createModal('<button id="btn1">First</button><button id="btn2">Second</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate

    activate(modal)

    expect(document.activeElement).toBe(modal.querySelector('#btn1'))
  })

  // #1302: every trap listens on document, so the outer one used to pull focus
  // out of the inner dialog and the inner one pull it back to its FIRST control,
  // leaving the dialog's other buttons unreachable with Tab.
  describe('stacked traps', () => {
    const tab = () => {
      const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      document.dispatchEvent(e)
      return e
    }

    it('only the innermost trap handles Tab, and the outer one resumes after it', () => {
      modal = createModal('<button id="outer1">A</button><button id="outer2">B</button>')
      const dialog = createModal('<button id="cancel">Cancel</button><button id="confirm">Confirm</button>')
      const outer = useFocusTrap()
      const inner = useFocusTrap()
      deactivateFn = outer.deactivate
      outer.activate(modal)
      inner.activate(dialog)

      // Cancel is not the last control, so the browser moves on by itself.
      expect(document.activeElement?.id).toBe('cancel')
      expect(tab().defaultPrevented).toBe(false)
      expect(document.activeElement?.id).toBe('cancel')

      inner.deactivate()
      dialog.remove()
      modal.querySelector<HTMLElement>('#outer2')!.focus()
      expect(tab().defaultPrevented).toBe(true)
      expect(document.activeElement?.id).toBe('outer1')
    })

    it('a trap whose element left the DOM unreleased does not disable the one beneath', () => {
      modal = createModal('<button id="outer1">A</button><button id="outer2">B</button>')
      const dialog = createModal('<button>Only</button>')
      const outer = useFocusTrap()
      const inner = useFocusTrap()
      deactivateFn = () => { inner.deactivate(); outer.deactivate() }
      outer.activate(modal)
      inner.activate(dialog)
      dialog.remove()

      modal.querySelector<HTMLElement>('#outer2')!.focus()
      tab()
      expect(document.activeElement?.id).toBe('outer1')
    })
  })

  it('focuses the container when no focusable elements exist', () => {
    modal = createModal('<p>No buttons here</p>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate

    activate(modal)

    expect(document.activeElement).toBe(modal)
    expect(modal.getAttribute('tabindex')).toBe('-1')
  })

  it('restores focus to previously focused element on deactivate', () => {
    const trigger = document.createElement('button')
    trigger.id = 'trigger'
    document.body.appendChild(trigger)
    trigger.focus()

    modal = createModal('<button id="inner">Inner</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate

    activate(modal)
    expect(document.activeElement).toBe(modal.querySelector('#inner'))

    deactivate()
    deactivateFn = null
    expect(document.activeElement).toBe(trigger)

    trigger.remove()
  })

  it.each([[true, false], [false, true]])('on close with touch=%s, refocuses the search field: %s', (touch, refocused) => {
    // iOS leaves focus in the field when a search result is tapped, so handing it
    // back on close raises the keyboard over the list.
    vi.stubGlobal('matchMedia', () => ({ matches: touch }))
    const search = document.createElement('input')
    search.type = 'search'
    document.body.appendChild(search)
    search.focus()

    modal = createModal('<button>Inner</button>')
    const { activate, deactivate } = useFocusTrap()
    activate(modal)
    deactivate()
    expect(document.activeElement === search).toBe(refocused)

    search.remove()
    vi.unstubAllGlobals()
  })

  it('traps Tab at the last element — wraps to first', () => {
    modal = createModal('<button id="a">A</button><button id="b">B</button><button id="c">C</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate
    activate(modal)

    const btnC = modal.querySelector<HTMLElement>('#c')!
    btnC.focus()

    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    const pd = vi.spyOn(event, 'preventDefault')
    document.dispatchEvent(event)

    expect(pd).toHaveBeenCalled()
    expect(document.activeElement).toBe(modal.querySelector('#a'))
  })

  it('traps Shift+Tab at the first element — wraps to last', () => {
    modal = createModal('<button id="a">A</button><button id="b">B</button><button id="c">C</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate
    activate(modal)

    expect(document.activeElement).toBe(modal.querySelector('#a'))

    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    const pd = vi.spyOn(event, 'preventDefault')
    document.dispatchEvent(event)

    expect(pd).toHaveBeenCalled()
    expect(document.activeElement).toBe(modal.querySelector('#c'))
  })

  it('skips disabled buttons in the focusable list', () => {
    modal = createModal('<button id="a">A</button><button id="b" disabled>B</button><button id="c">C</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate
    activate(modal)

    const btnC = modal.querySelector<HTMLElement>('#c')!
    btnC.focus()

    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    document.dispatchEvent(event)

    expect(document.activeElement).toBe(modal.querySelector('#a'))
  })

  it('does not interfere with non-Tab keys', () => {
    modal = createModal('<button id="a">A</button>')
    const { activate, deactivate } = useFocusTrap()
    deactivateFn = deactivate
    activate(modal)

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    const pd = vi.spyOn(event, 'preventDefault')
    document.dispatchEvent(event)

    expect(pd).not.toHaveBeenCalled()
  })

  it('cleans up event listener on deactivate', () => {
    modal = createModal('<input id="x" /><input id="y" />')
    const { activate, deactivate } = useFocusTrap()
    activate(modal)

    // Verify trap is active
    const inputY = modal.querySelector<HTMLElement>('#y')!
    inputY.focus()
    const trappedEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    document.dispatchEvent(trappedEvent)
    expect(document.activeElement).toBe(modal.querySelector('#x'))

    // Deactivate and verify Tab is no longer intercepted by this instance
    deactivate()
    deactivateFn = null

    inputY.focus()
    const freeEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    const pd = vi.spyOn(freeEvent, 'preventDefault')
    document.dispatchEvent(freeEvent)

    expect(pd).not.toHaveBeenCalled()
  })
})
