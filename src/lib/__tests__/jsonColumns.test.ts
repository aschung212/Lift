import { describe, it, expect, vi } from 'vitest'
import type { StreakHistoryEntry } from '../weeklyTarget'
import { streakHistoryToJson, parseStreakHistory } from '../jsonColumns'
import type { Json } from '../database.types'

vi.mock('../logger', () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
}))

describe('jsonColumns', () => {
  describe('StreakHistoryEntry round-trip', () => {
    it('round-trips StreakHistoryEntry[] through toJson/parse', () => {
      const history: StreakHistoryEntry[] = [
        { weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 },
        { weekStart: '2026-01-13', streakCount: 2, weeklyTarget: 4 },
      ]
      const json = streakHistoryToJson(history)
      const parsed = parseStreakHistory(json, [])
      expect(parsed).toEqual(history)
    })
  })

  // ── Parse: invalid/corrupt data ─────────────────────────────────

  describe('parseStreakHistory validation', () => {
    it('returns fallback for null', () => {
      const fallback: StreakHistoryEntry[] = [
        { weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 },
      ]
      expect(parseStreakHistory(null, fallback)).toBe(fallback)
    })

    it('returns fallback for non-array', () => {
      expect(parseStreakHistory('not-an-array' as Json, [])).toEqual([])
    })

    it('provides defaults for entries missing numeric fields', () => {
      const result = parseStreakHistory(
        [{ weekStart: '2026-01-06' }] as Json,
        [],
      )
      expect(result).toEqual([
        { weekStart: '2026-01-06', streakCount: 0, weeklyTarget: 3 },
      ])
    })

    it('drops the XP multiplier an older version stored', () => {
      const old: Json = [{ weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3, combinedMultiplier: 1.1 }]
      expect(parseStreakHistory(old, [])).toEqual([{ weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 }])
    })

    it('skips invalid entries but keeps valid ones', () => {
      const mixed: Json = [
        { weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 },
        { weekStart: 123, streakCount: 1, weeklyTarget: 3 },  // invalid weekStart type
        { weekStart: '2026-01-20', streakCount: 3, weeklyTarget: 3 },
      ]
      const result = parseStreakHistory(mixed, [])
      expect(result).toEqual([
        { weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 },
        { weekStart: '2026-01-20', streakCount: 3, weeklyTarget: 3 },
      ])
    })

    it('returns fallback when all entries have invalid weekStart', () => {
      const corrupt: Json = [
        { weekStart: 123, streakCount: 1, weeklyTarget: 3 },
      ]
      expect(parseStreakHistory(corrupt, [])).toEqual([])
    })

    it('returns empty array for empty remote array (not fallback)', () => {
      const fallback: StreakHistoryEntry[] = [
        { weekStart: '2026-01-06', streakCount: 1, weeklyTarget: 3 },
      ]
      expect(parseStreakHistory([], fallback)).toEqual([])
    })

    it('parses valid empty array', () => {
      expect(parseStreakHistory([], [])).toEqual([])
    })
  })
})
