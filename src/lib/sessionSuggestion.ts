/**
 * Which gym and muscle groups is this lifter about to train?
 *
 * Reads the answer out of history rather than asking for a schedule: every past
 * training day is reduced to one combo (gym + the tags that describe it), and
 * each combo seen is scored by how well it fits today. Four signals, in the
 * order they matter:
 *
 *   - what the lifter does AFTER a session like their last one (rotations:
 *     push → pull → legs, whatever weekday it falls on);
 *   - what they do on this WEEKDAY (fixed schedules, "the office gym on Tuesday");
 *   - how much of recent training it is at all;
 *   - whether it is DUE: a combo repeated every seven days is not up again the
 *     day after it was trained.
 *
 * Older sessions count for less, so a changed program takes over in weeks.
 * Once a set is logged today, combos that don't cover it drop away.
 *
 * Pure and clock-free, like `sessionPlan.ts`: `todayKey` is a parameter, and set
 * dates are bucketed through `setDayKey` (#746).
 */
import type { Exercise } from '../stores/workout'
import { daysBetweenISO, setDayKey } from './dates'
import { matchesGymFilter } from './gyms'

export interface SessionCombo {
  /** Null when history can't say which gym; applying it leaves the gym alone. */
  gym: string | null
  /** Tags to filter by, the one covering most of the session first. */
  tags: string[]
}

export interface SuggestionInput {
  /** Active exercises. An archived one can't be trained, so its days don't count. */
  exercises: readonly Exercise[]
  knownGyms: readonly string[]
  /** Day key → gym that was selected while logging (`gymDayLog.ts`). */
  gymByDay: Readonly<Record<string, string>>
  todayKey: string
}

export const MAX_SUGGESTIONS = 3
/** Fewer past sessions than this is not a pattern. */
export const MIN_SESSIONS = 3

const WINDOW_DAYS = 84
const HALF_LIFE_DAYS = 21
const MAX_TAGS = 3
/** Stop adding tags once this share of the session is described. */
const ENOUGH_COVERAGE = 0.85
/** A tag that adds less than this is accessory work, not what the day was about. */
const MIN_TAG_SHARE = 0.15
/** Shrinks a signal that rests on very little evidence. */
const PRIOR = 0.5

interface Session extends SessionCombo {
  day: string
  /** Sets per exercise, for checking a combo against today's work so far. */
  work: Map<Exercise, number>
}

const tagsOf = (ex: Exercise): readonly string[] => ex.tags ?? []

/**
 * The smallest set of tags that describes a session, picked greedily by sets
 * covered. On a tie the tag carried by fewer exercises wins: a day of nothing
 * but chest work is "Chest", not "Push", when every exercise carries both.
 */
function describeTags(work: Map<Exercise, number>, exercisesPerTag: Map<string, number>): string[] {
  const left = new Map([...work].filter(([ex]) => tagsOf(ex).length > 0))
  const total = [...left.values()].reduce((a, b) => a + b, 0)
  const picked: string[] = []
  let covered = 0
  while (left.size > 0 && picked.length < MAX_TAGS && covered < total * ENOUGH_COVERAGE) {
    const gain = new Map<string, number>()
    for (const [ex, sets] of left) {
      for (const tag of new Set(tagsOf(ex))) gain.set(tag, (gain.get(tag) ?? 0) + sets)
    }
    const [tag, sets] = [...gain].sort((a, b) =>
      b[1] - a[1]
      || (exercisesPerTag.get(a[0]) ?? 0) - (exercisesPerTag.get(b[0]) ?? 0)
      || a[0].localeCompare(b[0]),
    )[0]
    if (sets < total * MIN_TAG_SHARE) break
    picked.push(tag)
    covered += sets
    for (const ex of [...left.keys()]) if (tagsOf(ex).includes(tag)) left.delete(ex)
  }
  return picked
}

/**
 * The gym a session's exercises point at. Only an exercise tied to some gyms and
 * not others says anything, and a tie says nothing.
 */
function inferGym(work: Map<Exercise, number>, knownGyms: readonly string[]): string | null {
  const votes = new Map<string, number>()
  for (const [ex, sets] of work) {
    const at = knownGyms.filter(g => ex.gyms?.includes(g))
    if (at.length === 0 || (at.length === knownGyms.length && knownGyms.length > 1)) continue
    for (const g of at) votes.set(g, (votes.get(g) ?? 0) + sets / at.length)
  }
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1])
  return first && first[1] > (second?.[1] ?? 0) ? first[0] : null
}

/** Shared share of two tag sets, 0–1 (Jaccard). */
function tagOverlap(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1
  const shared = a.filter(t => b.includes(t)).length
  return shared / (a.length + b.length - shared)
}

function gymOverlap(a: string | null, b: string | null): number {
  if (a === b) return 1
  return a === null || b === null ? 0.7 : 0.25
}

/** Squared, so a day sharing one tag of three barely counts as the same day. */
const similarity = (a: SessionCombo, b: SessionCombo): number =>
  tagOverlap(a.tags, b.tags) ** 2 * gymOverlap(a.gym, b.gym)

const comboKey = (c: SessionCombo): string => JSON.stringify([c.gym, [...c.tags].sort()])

/** Same gym (or none implied) and exactly the same tags, in any order. */
export function isSameCombo(combo: SessionCombo, gym: string | null, tags: readonly string[]): boolean {
  return (combo.gym === null || combo.gym === gym)
    && combo.tags.length === tags.length
    && combo.tags.every(t => tags.includes(t))
}

function readSessions(input: SuggestionInput): Session[] {
  const { exercises, knownGyms, gymByDay, todayKey } = input
  const workByDay = new Map<string, Map<Exercise, number>>()
  const exercisesPerTag = new Map<string, number>()
  for (const ex of exercises) {
    for (const tag of new Set(tagsOf(ex))) {
      exercisesPerTag.set(tag, (exercisesPerTag.get(tag) ?? 0) + 1)
    }
    for (const s of ex.sets) {
      const day = setDayKey(s.date)
      if (day > todayKey) continue
      const work = workByDay.get(day) ?? new Map<Exercise, number>()
      work.set(ex, (work.get(ex) ?? 0) + 1)
      workByDay.set(day, work)
    }
  }
  return [...workByDay]
    .filter(([day]) => daysBetweenISO(day, todayKey) <= WINDOW_DAYS)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, work]) => ({
      day,
      work,
      gym: knownGyms.includes(gymByDay[day]) ? gymByDay[day] : inferGym(work, knownGyms),
      tags: describeTags(work, exercisesPerTag),
    }))
    .filter(s => s.gym !== null || s.tags.length > 0)
}

/** 1 when the combo is up again by its own usual gap, less when it is too soon. */
function dueness(combo: SessionCombo, past: readonly Session[], todayKey: string): number {
  const days = past.filter(s => tagOverlap(s.tags, combo.tags) >= 0.5).map(s => s.day)
  if (days.length < 2) return 1
  const gaps = days.slice(1).map((d, i) => daysBetweenISO(days[i], d)).sort((a, b) => a - b)
  const typical = gaps[Math.floor(gaps.length / 2)]
  const since = daysBetweenISO(days[days.length - 1], todayKey)
  return Math.max(0.2, Math.min(1, since / typical))
}

/** Share of today's tagged sets that would still be listed under these tags. */
function coversToday(combo: SessionCombo, today: Session): number {
  let total = 0
  let covered = 0
  for (const [ex, sets] of today.work) {
    if (tagsOf(ex).length === 0) continue
    total += sets
    if (combo.tags.length === 0 || combo.tags.some(t => tagsOf(ex).includes(t))) covered += sets
  }
  return total === 0 ? 1 : covered / total
}

/** Up to `MAX_SUGGESTIONS` combos for today, most likely first. */
export function suggestSessions(input: SuggestionInput): SessionCombo[] {
  const { exercises, knownGyms, todayKey } = input
  const sessions = readSessions(input)
  const today = sessions.find(s => s.day === todayKey)
  const past = sessions.filter(s => s.day !== todayKey)
  if (past.length < MIN_SESSIONS) return []

  const last = past[past.length - 1]
  const weekday = new Date(todayKey + 'T12:00:00').getDay()
  const evidence = past.map((session, i) => ({
    session,
    weight: 0.5 ** (daysBetweenISO(session.day, todayKey) / HALF_LIFE_DAYS),
    sameWeekday: new Date(session.day + 'T12:00:00').getDay() === weekday ? 1 : 0,
    // Tags only: which gym the last session was at says little about the rotation.
    followsLast: i === 0 ? 0 : tagOverlap(past[i - 1].tags, last.tags) ** 2,
  }))

  /** Weighted share of the evidence that looks like `combo`. */
  function share(combo: SessionCombo, weigh: (e: typeof evidence[number]) => number): number {
    let hit = 0
    let all = PRIOR
    for (const e of evidence) {
      const w = e.weight * weigh(e)
      all += w
      hit += w * similarity(combo, e.session)
    }
    return hit / all
  }

  // Latest first, so a combo keeps the tag order of the last time it was done.
  const candidates = new Map<string, SessionCombo>()
  for (const { gym, tags } of [...past].reverse()) {
    const combo = { gym, tags }
    if (!candidates.has(comboKey(combo))) candidates.set(comboKey(combo), combo)
  }

  const scored = [...candidates.values()]
    // Applying a suggestion must never land on an empty list, or on a tag the
    // chip row doesn't show: gym membership may have changed since that day.
    .filter(combo => combo.tags.every(t => exercises.some(ex =>
      tagsOf(ex).includes(t) && matchesGymFilter(ex.gyms, combo.gym, knownGyms))))
    .map(combo => {
      let score = 0.3 * share(combo, () => 1)
        + share(combo, e => e.sameWeekday)
        + share(combo, e => e.followsLast)
      if (today) {
        score *= coversToday(combo, today) ** 2
        if (today.gym) score *= gymOverlap(combo.gym, today.gym)
      } else {
        score *= dueness(combo, past, todayKey)
      }
      return { combo, score }
    })
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score)

  // The same muscle groups with and without a known gym are one suggestion.
  return scored
    .filter(({ combo }) => combo.gym !== null
      || !scored.some(o => o.combo.gym !== null && tagOverlap(o.combo.tags, combo.tags) === 1))
    .slice(0, MAX_SUGGESTIONS)
    .map(s => s.combo)
}
