import { uuid, endOfDayISO } from './uuid'
import type { Exercise, WorkoutSet } from '../stores/workout'

export interface ImportResult {
  exercises: Exercise[]
  totalSets: number
  skippedRows: number
  format: 'strong' | 'hevy' | 'logbook' | 'unknown'
}

/** Epley formula: weight × (1 + reps / 30) */
function estimated1RM(weight: number, reps: number): number {
  if (reps <= 0 || weight <= 0) return 0
  if (reps === 1) return weight
  return Math.round(weight * (1 + reps / 30))
}

/** Convert kg to lbs */
function kgToLbs(kg: number): number {
  return Math.round(kg * 2.20462 * 10) / 10
}

/** Parse a CSV string into rows of string arrays, handling quoted fields */
function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let i = 0
  while (i < text.length) {
    const row: string[] = []
    while (i < text.length) {
      if (text[i] === '"') {
        // Quoted field
        i++
        let field = ''
        while (i < text.length) {
          if (text[i] === '"') {
            if (text[i + 1] === '"') {
              field += '"'
              i += 2
            } else {
              i++ // closing quote
              break
            }
          } else {
            field += text[i]
            i++
          }
        }
        row.push(field)
        if (text[i] === ',') i++
        else if (text[i] === '\n' || text[i] === '\r') break
      } else {
        // Unquoted field
        let field = ''
        while (i < text.length && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') {
          field += text[i]
          i++
        }
        row.push(field)
        if (text[i] === ',') i++
        else break
      }
    }
    // Skip line endings
    if (text[i] === '\r') i++
    if (text[i] === '\n') i++
    if (row.length > 0 && row.some(f => f.trim())) rows.push(row)
  }
  return rows
}

function detectFormat(headers: string[]): 'strong' | 'hevy' | 'logbook' | 'unknown' {
  const lower = headers.map(h => h.toLowerCase().trim())
  if (lower.includes('exercise name') && lower.includes('set order')) return 'strong'
  if (lower.includes('exercise_title') && lower.includes('set_index')) return 'hevy'
  if (lower.includes('exercise') && lower.includes('estimated 1rm')) return 'logbook'
  return 'unknown'
}

function parseDate(dateStr: string): string {
  const trimmed = dateStr.trim()
  // ISO format: 2026-04-05 or 2026-04-05T23:59:59Z
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return endOfDayISO(trimmed.slice(0, 10))
  }
  // US format: 04/05/2026 or 4/5/2026
  const usMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (usMatch) {
    const [, m, d, y] = usMatch
    return endOfDayISO(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`)
  }
  // Fallback: try Date.parse
  const parsed = new Date(trimmed)
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString()
  }
  return ''
}

/** Where each app keeps the fields we read. A column the file lacks is -1. */
interface Columns {
  date: number
  exercise: number
  weight: number
  isKg?: (row: string[]) => boolean
  tags?: number
  attempted?: number
  bodyweightLoaded?: number
  lifterWeight?: number
}

type ColumnFinder = (name: string) => number

function strongColumns(col: ColumnFinder): Columns {
  // Strong exports weights in the user's app unit (LIFT-1215). Two in-file
  // signals identify kg data: a "Weight (kg)" column header (regional
  // variant), or a per-row "Weight Unit" column. A bare "weight" column with
  // neither signal keeps the legacy lbs assumption. Previously kg was never
  // converted (a 100 kg squat imported as a 100 lb one) and the
  // "Weight (kg)" header variant matched nothing, silently skipping every
  // row of the file.
  const weightKg = col('weight (kg)')
  const unit = col('weight unit')
  return {
    date: col('date'),
    exercise: col('exercise name'),
    weight: weightKg !== -1 ? weightKg : col('weight'),
    isKg: row => weightKg !== -1 || !!row[unit]?.toLowerCase().includes('kg'),
  }
}

function hevyColumns(col: ColumnFinder): Columns {
  return { date: col('start_time'), exercise: col('exercise_title'), weight: col('weight_kg'), isKg: () => true }
}

function logbookColumns(col: ColumnFinder): Columns {
  // Exports label the column "Weight (lbs)" since LIFT-1215; older exports
  // used bare "Weight". Accept both so every Logbook export round-trips.
  const weightLabeled = col('weight (lbs)')
  return {
    date: col('date'),
    exercise: col('exercise'),
    weight: weightLabeled !== -1 ? weightLabeled : col('weight'),
    tags: col('tags'),
    // Appended in #1271; absent from every export written before it.
    attempted: col('went for next rep'),
    // Appended in #1542.
    bodyweightLoaded: col('bodyweight loaded'),
    lifterWeight: col('lifter weight (lbs)'),
  }
}

const COLUMNS = { strong: strongColumns, hevy: hevyColumns, logbook: logbookColumns }

const isYes = (cell: string | undefined) => cell?.trim().toLowerCase() === 'yes'

function importRows(rows: string[][], format: keyof typeof COLUMNS): ImportResult {
  const col: ColumnFinder = name => rows[0].findIndex(h => h.toLowerCase().trim() === name)
  const {
    date: iDate, exercise: iExercise, weight: iWeight, isKg, tags: iTags = -1, attempted = -1,
    bodyweightLoaded = -1, lifterWeight = -1,
  } = COLUMNS[format](col)
  const iReps = col('reps')
  const iRPE = col('rpe')

  const exerciseMap = new Map<string, Exercise>()
  let totalSets = 0
  let skippedRows = 0

  for (const row of rows.slice(1)) {
    const name = row[iExercise]?.trim()
    const rawWeight = parseFloat(row[iWeight]) || 0
    const weight = isKg?.(row) ? kgToLbs(rawWeight) : rawWeight
    const reps = parseInt(row[iReps]) || 0
    const date = parseDate(row[iDate] || '')
    const tags = row[iTags]?.split(';').map(t => t.trim()).filter(Boolean) ?? []

    if (!name || !date || (weight === 0 && reps === 0)) {
      skippedRows++
      continue
    }

    const key = name.toLowerCase()
    const exercise = exerciseMap.get(key) ?? { id: uuid(), name, tags, sets: [] }
    exerciseMap.set(key, exercise)
    // Merge tags from multiple rows
    for (const tag of tags) {
      if (!exercise.tags.includes(tag)) exercise.tags.push(tag)
    }
    if (isYes(row[bodyweightLoaded])) exercise.bodyweightLoaded = true
    const set: WorkoutSet = {
      id: uuid(),
      date,
      weight,
      reps,
      estimated1RM: estimated1RM(weight, reps),
    }
    const rpe = parseFloat(row[iRPE])
    if (rpe >= 6 && rpe <= 10) set.rpe = rpe
    if (isYes(row[attempted])) set.attemptedNextRep = true
    const bodyweight = parseFloat(row[lifterWeight])
    if (bodyweight > 0) set.bodyweight = bodyweight
    exercise.sets.push(set)
    totalSets++
  }

  return { exercises: [...exerciseMap.values()], totalSets, skippedRows, format }
}

/**
 * Parse a CSV file and return exercises with sets.
 * Auto-detects Strong, Hevy, and Logbook formats.
 */
export function importCSV(text: string): ImportResult {
  // Skip comment lines (Logbook export starts with #)
  const lines = text.split('\n')
  const dataStart = lines.findIndex(l => !l.startsWith('#') && l.trim())
  const cleanText = lines.slice(dataStart).join('\n')

  const rows = parseCSV(cleanText)
  if (rows.length < 2) {
    return { exercises: [], totalSets: 0, skippedRows: 0, format: 'unknown' }
  }

  const format = detectFormat(rows[0])
  if (format === 'unknown') return { exercises: [], totalSets: 0, skippedRows: rows.length - 1, format }
  return importRows(rows, format)
}
