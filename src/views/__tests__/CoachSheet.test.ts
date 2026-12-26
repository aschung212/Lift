import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import CoachSheet from '../CoachSheet.vue'

// CoachSheet is a view that touches stores + supabase; mock those boundaries so
// the test exercises the component in isolation.
vi.mock('../../stores/workout', () => ({
  useWorkoutStore: () => ({ exercises: [], getOverloadSuggestion: () => null }),
}))
vi.mock('../../stores/bodyweight', () => ({ useBodyweightStore: () => ({ entries: [] }) }))
vi.mock('../../stores/progression', () => ({
  useProgressionStore: () => ({ weeklyTarget: 3, streakWeeks: 0 }),
}))
vi.mock('../../composables/useWeightUnit', () => ({
  useWeightUnit: () => ({ weightUnit: { value: 'lb' }, displayWeight: (w: number) => w }),
}))
vi.mock('../../composables/useAnalytics', () => ({
  useAnalytics: () => ({ logEvent: vi.fn(), tabSwitch: vi.fn(), flushEngagement: vi.fn() }),
}))
vi.mock('../../lib/supabase', () => ({ isPreviewMode: { value: false }, supabase: null }))
vi.mock('../../stores/preferences', () => {
  const profile = {
    version: 2, experience: '', primaryGoal: '', injuries: '', reviewMode: 'deep_audit',
  }
  return {
    usePreferencesStore: () => ({
      coachProfile: profile,
      setCoachProfile: (p: Record<string, unknown>) => Object.assign(profile, p),
    }),
  }
})

let wrapper: VueWrapper | null = null

function mountSheet() {
  wrapper = mount(CoachSheet, { attachTo: document.body })
  return wrapper
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('CoachSheet', () => {
  it('emits close when the close button is pressed', async () => {
    const w = mountSheet()
    // The dialog is teleported to <body>, so query the document, not the wrapper tree.
    const closeBtn = document.body.querySelector<HTMLButtonElement>('.coachClose')
    expect(closeBtn).not.toBeNull()
    closeBtn!.click()
    await nextTick()
    expect(w.emitted('close')).toBeTruthy()
  })
})

describe('CoachSheet — bring-your-own-AI export (open loop)', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const clickNames: string[] = []

  beforeEach(() => {
    writeText.mockClear()
    clickNames.length = 0
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickNames.push(this.download)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the export panel', () => {
    mountSheet()
    const text = document.body.textContent ?? ''
    expect(text).toContain('Bring your own AI')
    expect(text).toContain('Copy to clipboard')
    expect(text).toContain('Download file')
    expect(text).toContain('Nothing leaves Logbook until you paste it')
    expect(document.body.querySelector('.coachExportActions')).not.toBeNull()
  })

  it('copies the recommended prompt + training data to the clipboard', async () => {
    mountSheet()
    const copyBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.coachPrimaryBtn')].find(
      (b) => /Copy to clipboard/.test(b.textContent ?? ''),
    )
    expect(copyBtn).not.toBeNull()
    copyBtn!.click()
    await flushPromises()
    await nextTick()
    expect(writeText).toHaveBeenCalledTimes(1)
    const payloadText = writeText.mock.calls[0][0] as string
    // Carries the analyst instructions, the athlete block, AND the data block.
    expect(payloadText).toMatch(/coach and data analyst/)
    expect(payloadText).toContain('<athlete>')
    expect(payloadText).toContain('review_mode')
    expect(payloadText).toContain('<data>')
    // Open loop: the prompt asks for prose, not JSON.
    expect(payloadText).toContain('no JSON')
    expect(document.body.textContent).toContain('Copied to clipboard')
  })

  it('downloads the export as a dated markdown file', async () => {
    mountSheet()
    const dlBtn = [...document.body.querySelectorAll<HTMLButtonElement>('.coachSecondaryBtn')].find(
      (b) => /Download file/.test(b.textContent ?? ''),
    )
    expect(dlBtn).not.toBeNull()
    dlBtn!.click()
    await nextTick()
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(clickNames[0]).toMatch(/^logbook-ai-review-\d{4}-\d{2}-\d{2}\.md$/)
  })

  it('offers a review-depth control and a profile entry point', () => {
    mountSheet()
    const text = document.body.textContent ?? ''
    expect(text).toContain('Deep audit')
    expect(text).toContain('Quick check-in')
    expect(text).toContain('Your profile')
    // Deep audit is the default selection.
    const active = document.body.querySelector('.coachModeSeg.on')
    expect(active?.textContent).toContain('Deep audit')
    expect(document.body.querySelector('.coachProfileRow')).not.toBeNull()
  })

  it('exposes a bodyweight opt-out that starts included and toggles off', async () => {
    mountSheet()
    const toggle = document.body.querySelector<HTMLButtonElement>('.coachToggleRow .glassToggle')
    expect(toggle).not.toBeNull()
    expect(toggle!.getAttribute('aria-checked')).toBe('true')
    toggle!.click()
    await nextTick()
    expect(toggle!.getAttribute('aria-checked')).toBe('false')
  })
})
