import { describe, it, expect, afterEach } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ThemeStatsSheet from '../ThemeStatsSheet.vue'

enableAutoUnmount(afterEach)

describe('ThemeStatsSheet (#1446)', () => {
  it('is a labelled dialog that locks the page behind it and closes on Escape', async () => {
    const wrapper = mount(ThemeStatsSheet, {
      props: { visible: true, label: 'Origin', stats: null },
      global: { stubs: { teleport: true, transition: true } },
      attachTo: document.body,
    })
    await nextTick()
    const dialog = wrapper.get('[role="dialog"][aria-modal="true"]')
    expect(wrapper.get(`#${dialog.attributes('aria-labelledby')}`).text()).toBe('Origin')
    expect(document.documentElement.classList.contains('modal-open')).toBe(true)
    expect(dialog.element.contains(document.activeElement)).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ visible: false })
    expect(document.documentElement.classList.contains('modal-open')).toBe(false)
  })
})
