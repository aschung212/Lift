/**
 * Training histories for the evals: a file a lifter exported, or invented ones.
 * Never commit an export. It is one person's training log.
 */
import { readFileSync } from 'node:fs'
import type { Exercise, WorkoutSet } from '../../src/stores/workout'
import { importCSV } from '../../src/lib/csvImport'
import { epley } from '../../src/lib/epley'
import { parseExercises } from '../../src/lib/parseGuards'

/**
 * Read a Logbook JSON export, or a CSV from Logbook, Strong or Hevy. The JSON
 * export carries no ids, so they are numbered here.
 */
export function readHistory(path: string): Exercise[] {
  const text = readFileSync(path, 'utf8')
  if (!text.trimStart().startsWith('{')) return requireSets(importCSV(text).exercises, path)

  const raw = JSON.parse(text) as { exercises?: { sets?: object[] }[] }
  return requireSets(parseExercises((raw.exercises ?? []).map((ex, i) => ({
    id: `ex-${i}`,
    ...ex,
    sets: (ex.sets ?? []).map((set, j) => ({ id: `ex-${i}-${j}`, ...set })),
  }))), path)
}

function requireSets(exercises: Exercise[], path: string): Exercise[] {
  if (!exercises.some(ex => ex.sets.length > 0)) throw new Error(`No sets found in ${path}`)
  return exercises
}

/** Small seeded generator (mulberry32), so an invented lifter is the same every run. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Split = Record<string, [name: string, tags: string[], startLbs: number][]>

const SPLIT: Split = {
  Push: [['Bench Press', ['Push', 'Chest'], 155], ['Overhead Press', ['Push', 'Shoulders'], 95], ['Pushdown', ['Push', 'Arms'], 50]],
  Pull: [['Row', ['Pull', 'Back'], 135], ['Pulldown', ['Pull', 'Back'], 120], ['Curl', ['Pull', 'Arms'], 30]],
  Legs: [['Squat', ['Legs'], 205], ['Leg Press', ['Legs'], 270], ['Leg Curl', ['Legs'], 80]],
}

interface Habit {
  /** Weekdays trained, 0 = Monday, in split order. */
  weekdays: number[]
  /** The sets of one exercise, given its working weight and how many times it has been trained. */
  sets: (working: number, session: number, random: () => number) => [weight: number, reps: number][]
  /** Pounds added to the working weight after this many sessions. */
  addEvery: number
  /** Chance of skipping a training day. */
  skip: number
}

const plate = (lbs: number) => Math.round(lbs / 5) * 5

const HABITS: Record<string, Habit> = {
  /** Same sets every time, a little more weight each month. */
  steady: { weekdays: [0, 2, 4], addEvery: 5, skip: 0.05, sets: w => [[w, 8], [w, 8], [w, 8]] },
  /** Warms up, builds to a top set, backs off. */
  pyramid: {
    weekdays: [0, 1, 3, 4], addEvery: 4, skip: 0.1,
    sets: (w, _, random) => [[plate(w * 0.5), 10], [plate(w * 0.75), 6], [w, random() < 0.3 ? 4 : 5], [plate(w * 0.8), 8]],
  },
  /** Adds a rep each session, then weight; the last set often falls short. */
  doubleProgression: {
    weekdays: [0, 2, 4], addEvery: 4, skip: 0.1,
    sets: (w, n, random) => {
      const reps = 8 + (n % 4)
      return [[w, reps], [w, reps], [w, reps - (random() < 0.6 ? 1 : 0)]]
    },
  },
  /** Picks by feel. */
  byFeel: {
    weekdays: [1, 3, 5], addEvery: 6, skip: 0.25,
    sets: (w, _, random) => Array.from({ length: 2 + Math.floor(random() * 3) }, () =>
      [plate(w + (random() - 0.5) * 20), 6 + Math.floor(random() * 6)] as [number, number]),
  },
}

/** Twenty weeks of training for each habit, ending the Sunday before `endMonday`. */
export function inventedLifters(endMonday = '2026-06-01'): Record<string, Exercise[]> {
  const WEEKS = 20
  const end = Date.parse(`${endMonday}T00:00:00Z`)
  return Object.fromEntries(Object.entries(HABITS).map(([name, habit], h) => {
    const random = seeded(h + 1)
    const exercises: Exercise[] = Object.values(SPLIT).flat().map(([exName, tags]) => ({ id: exName, name: exName, tags, sets: [] }))
    const splits = Object.keys(SPLIT)
    let trained = 0
    for (let week = 0; week < WEEKS; week++) {
      for (const weekday of habit.weekdays) {
        if (random() < habit.skip) continue
        const day = new Date(end - ((WEEKS - week) * 7 - weekday) * 864e5).toISOString().slice(0, 10)
        const session = Math.floor(trained / splits.length)
        for (const [exName, , start] of SPLIT[splits[trained % splits.length]]) {
          const ex = exercises.find(e => e.id === exName)!
          const working = start + 5 * Math.floor(session / habit.addEvery)
          for (const [weight, reps] of habit.sets(working, session, random)) {
            const set: WorkoutSet = { id: `${exName}-${ex.sets.length}`, date: `${day}T23:59:00.000Z`, weight, reps, estimated1RM: epley(weight, reps) }
            ex.sets.push(set)
          }
        }
        trained++
      }
    }
    return [name, exercises]
  }))
}
