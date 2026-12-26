import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import CoachProfileSheet from '../CoachProfileSheet.vue'
import { usePreferencesStore } from '../../stores/preferences'

// The sheet only touches the preferences store; stub the modal + network edges.
vi.mock('../../composables/useModal', () => ({
  useModal: () => ({ open: vi.fn(), close: vi.fn(), trapRef: { value: null } }),
}))
vi.mock('../../lib/supabase', () => ({ isPreviewMode: { value: false }, supabase: null }))

let wrapper: VueWrapper | null = null

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('CoachProfileSheet', () => {
  it('saves edited fields to the preferences store and emits close', async () => {
    const store = usePreferencesStore()
    const w = mount(CoachProfileSheet, { attachTo: document.body })
    wrapper = w

    const advancedBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.cpSegment')].find(
      (b) => b.textContent?.trim() === 'Advanced',
    )
    expect(advancedBtn).toBeDefined()
    advancedBtn!.click()
    await nextTick()

    const injuries = document.body.querySelector<HTMLTextAreaElement>('.cpTextarea')!
    injuries.value = 'cranky left shoulder'
    injuries.dispatchEvent(new Event('input'))
    await nextTick()

    const saveBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.coachPrimaryBtn')].find(
      (b) => /Save profile/.test(b.textContent ?? ''),
    )
    saveBtn!.click()
    await nextTick()

    expect(store.coachProfile.experience).toBe('advanced')
    expect(store.coachProfile.injuries).toBe('cranky left shoulder')
    expect(w.emitted('saved')).toBeTruthy()
    expect(w.emitted('close')).toBeTruthy()
  })

  it('discards edits on cancel (does not write to the store)', async () => {
    const store = usePreferencesStore()
    const w = mount(CoachProfileSheet, { attachTo: document.body })
    wrapper = w

    const beginnerBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.cpSegment')].find(
      (b) => b.textContent?.trim() === 'Beginner',
    )
    beginnerBtn!.click()
    await nextTick()

    const cancelBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.coachSecondaryBtn')].find(
      (b) => /Cancel/.test(b.textContent ?? ''),
    )
    cancelBtn!.click()
    await nextTick()

    expect(store.coachProfile.experience).toBe('') // unchanged
    expect(w.emitted('close')).toBeTruthy()
    expect(w.emitted('saved')).toBeFalsy()
  })

  it('asks only for experience, goal and injuries', () => {
    wrapper = mount(CoachProfileSheet, { attachTo: document.body })
    const labels = [...document.body.querySelectorAll('.cpGroupLabel, .cpFieldLabel')].map((l) => l.textContent?.trim())
    expect(labels).toEqual(['Experience', 'Primary goal', 'Injuries / limitations'])
  })
})
