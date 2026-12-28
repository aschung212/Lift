/**
 * Prints the replay scores. `HISTORY=path/to/export.json npm run eval:replay`
 * scores a real history; without it, only the invented lifters.
 *
 * The latest eight weeks of a real history stay hidden until `FINAL=1`. Looking
 * at them while tuning would turn them into tuning data.
 */
import { writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { inventedLifters, readHistory } from './history'
import { HELD_OUT_DAYS, replay, score, splitReplay, type Replay, type Scores } from './replay'

const { HISTORY, FINAL, MISSES, REPLAY_OUT } = process.env

const line = (name: string, s: Scores) => [
  name.padEnd(24), `${s.oneTap}%`.padStart(8), `${s.outcomes.repsOff}%`.padStart(9), `${s.outcomes.weightOff}%`.padStart(11),
  `${s.outcomes.nudge}%`.padStart(7), `${s.outcomes.noOffer}%`.padStart(9), `${s.sessionGuess}%`.padStart(9),
  String(s.sets).padStart(7),
].join('')

function misses({ sets }: Replay): string[] {
  return sets.filter(s => s.outcome !== 'oneTap' && s.offered).slice(-Number(MISSES)).map(s =>
    `  ${s.day}  ${s.exercise}, set ${s.position + 1}: offered ${s.offered!.weight} × ${s.offered!.reps}, logged ${s.logged.weight} × ${s.logged.reps}`)
}

it('replays the histories', async () => {
  const scores: Record<string, Scores> = {}
  const extra: string[] = []
  for (const [name, history] of Object.entries(inventedLifters())) scores[name] = score(await replay(history))
  if (HISTORY) {
    const { tuning, heldOut } = splitReplay(await replay(readHistory(HISTORY)))
    // All of a short history is held out. Zeros would read as a score.
    if (tuning.sets.length) scores['your history'] = score(tuning)
    else extra.push('', `Your history has no sets older than its latest ${HELD_OUT_DAYS / 7} weeks, and those are held out. FINAL=1 scores them.`)
    if (FINAL) scores['your latest 8 weeks'] = score(heldOut)
    if (MISSES && tuning.sets.length) extra.push('', 'Latest misses (lbs):', ...misses(tuning))
  }
  if (REPLAY_OUT) {
    writeFileSync(REPLAY_OUT, JSON.stringify(scores))
    if (extra.length) process.stderr.write(extra.join('\n') + '\n')
  } else process.stdout.write([
    '', `${'% of sets'.padEnd(24)} one tap reps off weight off  nudge no offer  session   sets`,
    ...Object.entries(scores).map(([name, s]) => line(name, s)), ...extra, '', '',
  ].join('\n'))
})
