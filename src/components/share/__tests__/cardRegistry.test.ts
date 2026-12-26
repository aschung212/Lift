import { describe, it, expect } from 'vitest'
import { eligibleSquareCards, eligibleStoryCards, findCard, recapCards, resolveInitialCard, RECAP_CARDS, SQUARE_CARDS, STORY_CARDS } from '../cardRegistry'
import type { SessionSummary } from '../../../lib/sessionSummary'

function makeSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    rawDate: '2026-04-21',
    date: 'Tue, Apr 21',
    duration: '1h 14m',
    totalVolume: 24850,
    setsCompleted: 18,
    exercises: 5,
    prs: 0,
    repPRs: 0,
    bestSet: { exerciseId: 'ex1', name: 'Bench', load: { value: '225', unit: 'lbs' }, reps: 5, e1RM: 263, isPR: false },
    highlights: [],
    weekVolume: [0, 24850, 0, 0, 0, 0, 0],
    priorWeekVolume: 18200,
    streak: 4,
    unitLabel: 'lbs',
    ...overrides,
  }
}

describe('cardRegistry', () => {
  it('exposes 3 square cards and 1 story card', () => {
    expect(SQUARE_CARDS.map((c) => c.id)).toEqual(['bold-flood', 'best-set', 'pr-focus'])
    expect(STORY_CARDS.map((c) => c.id)).toEqual(['bold-flood-story'])
  })

  it('hides PR Focus when no PRs were set', () => {
    const cards = eligibleSquareCards(makeSummary({ prs: 0 }))
    expect(cards.find((c) => c.id === 'pr-focus')).toBeUndefined()
  })

  it('shows AND promotes PR Focus to first when prs > 0', () => {
    const cards = eligibleSquareCards(makeSummary({ prs: 2 }))
    expect(cards[0].id).toBe('pr-focus')
  })

  it('hides PR Focus when prs > 0 but bestSet is null (defensive)', () => {
    const cards = eligibleSquareCards(makeSummary({ prs: 1, bestSet: null }))
    expect(cards.find((c) => c.id === 'pr-focus')).toBeUndefined()
  })

  it('returns 2 squares when there is no PR (PR Focus hidden)', () => {
    const cards = eligibleSquareCards(makeSummary({ prs: 0 }))
    expect(cards).toHaveLength(2)
  })

  it('returns all 3 squares when there is a PR', () => {
    const cards = eligibleSquareCards(makeSummary({ prs: 1 }))
    expect(cards).toHaveLength(3)
  })

  it('preserves the original ordering of the non-PR cards when promoting', () => {
    const withoutPR = eligibleSquareCards(makeSummary({ prs: 0 })).map((c) => c.id)
    const withPR = eligibleSquareCards(makeSummary({ prs: 1 })).map((c) => c.id)
    expect(withPR[0]).toBe('pr-focus')
    expect(withPR.slice(1)).toEqual(withoutPR)
  })

  it('returns the story card regardless of PR state', () => {
    expect(eligibleStoryCards(makeSummary({ prs: 0 }))).toHaveLength(1)
    expect(eligibleStoryCards(makeSummary({ prs: 5 }))).toHaveLength(1)
  })

  it('findCard locates entries by id from any bucket', () => {
    expect(findCard('bold-flood')?.format).toBe('square')
    expect(findCard('bold-flood-story')?.format).toBe('story')
    expect(findCard('year-recap')?.format).toBe('square')
    expect(findCard('does-not-exist')).toBeNull()
  })

  // ── Year-recap bucket (#1018) ────────────────────────────────────────
  describe('recap cards', () => {
    it('exposes one recap card per format', () => {
      expect(RECAP_CARDS).toHaveLength(2)
      expect(recapCards('square').map((c) => c.id)).toEqual(['year-recap'])
      expect(recapCards('story').map((c) => c.id)).toEqual(['year-recap-story'])
    })

    it('keeps recap cards out of the session picker', () => {
      // A recap card offered by the post-workout picker would be mounted with a
      // `summary` prop it does not declare and rasterize to a blank PNG — a
      // failure nobody sees until after the share.
      const ids = [
        ...eligibleSquareCards(makeSummary({ prs: 1 })).map((c) => c.id),
        ...eligibleStoryCards(makeSummary()).map((c) => c.id),
      ]
      for (const recap of RECAP_CARDS) expect(ids).not.toContain(recap.id)
    })

    it('carries no summary-typed eligibility predicate', () => {
      // Whether a year is shareable is `buildYearRecap` returning non-null,
      // which is also what gates the entry point. A second threshold here could
      // only ever disagree with it.
      for (const card of RECAP_CARDS) expect(card.eligible).toBeUndefined()
    })

    it('resolveInitialCard refuses a recap id against a session summary', () => {
      expect(resolveInitialCard(makeSummary({ prs: 1 }), 'year-recap')).toBeNull()
    })
  })

  describe('resolveInitialCard (#716)', () => {
    it('resolves pr-focus to square format at index 0 when a PR is present', () => {
      // PR Focus is promoted to the front of the eligible square list.
      const res = resolveInitialCard(makeSummary({ prs: 1 }), 'pr-focus')
      expect(res).toEqual({ format: 'square', index: 0 })
    })

    it('resolves a non-promoted square card to its eligible index', () => {
      const res = resolveInitialCard(makeSummary({ prs: 0 }), 'best-set')
      const expectedIdx = eligibleSquareCards(makeSummary({ prs: 0 })).findIndex((c) => c.id === 'best-set')
      expect(res).toEqual({ format: 'square', index: expectedIdx })
    })

    it('resolves a story card to its story-bucket index', () => {
      const res = resolveInitialCard(makeSummary(), 'bold-flood-story')
      const expectedIdx = eligibleStoryCards(makeSummary()).findIndex((c) => c.id === 'bold-flood-story')
      expect(res).toEqual({ format: 'story', index: expectedIdx })
    })

    it('returns null for an unknown card id', () => {
      expect(resolveInitialCard(makeSummary({ prs: 1 }), 'does-not-exist')).toBeNull()
    })

    it('returns null when the card exists but is ineligible for this summary', () => {
      // pr-focus is hidden when there are no PRs — caller should fall back.
      expect(resolveInitialCard(makeSummary({ prs: 0 }), 'pr-focus')).toBeNull()
    })
  })
})
