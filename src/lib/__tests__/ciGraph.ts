import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'

/**
 * Works out which jobs of ci.yml would run, from their real `needs` and `if`.
 * GitHub's rules, as confirmed by running this graph there with empty steps
 * (#1693): a job without a status function in its `if` is skipped when anything
 * behind it failed or was skipped, and `!cancelled()` lifts that.
 */

export interface Step {
  id?: string
  name?: string
  if?: string
  run?: string
  uses?: string
  with?: Record<string, string>
}
export interface Job {
  needs?: string | string[]
  if?: string
  concurrency?: { group: string; queue?: string; 'cancel-in-progress'?: boolean }
  steps?: Step[]
}
export type Result = 'success' | 'failure' | 'cancelled' | 'skipped'

export const workflow = parse(
  readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8'),
) as { concurrency: { group: string }; jobs: Record<string, Job> }

export const { jobs } = workflow
export const needsOf = (name: string): string[] => [jobs[name].needs ?? []].flat()

interface Scenario {
  event?: 'push' | 'pull_request' | 'workflow_dispatch'
  /** What the `plan` job answers. */
  plan?: { 'tested-run'?: string; migrated?: string }
  /** Jobs that do not succeed when they run. */
  ends?: Record<string, Result>
}

export function simulate({ event = 'push', plan = {}, ends = {} }: Scenario = {}): Record<string, Result> {
  const results: Record<string, Result> = {}
  const ref = event === 'pull_request' ? 'refs/pull/1/merge' : 'refs/heads/master'

  const resultOf = (name: string): Result => {
    results[name] ??= shouldRun(name) ? (ends[name] ?? 'success') : 'skipped'
    return results[name]
  }
  const behind = (name: string): string[] => needsOf(name).flatMap((n) => [n, ...behind(n)])

  const shouldRun = (name: string): boolean => {
    const condition = (jobs[name].if ?? 'success()').replace(/^\$\{\{|\}\}$/g, '')
    const output = (key: string) => (results.plan === 'success' ? (plan[key as keyof typeof plan] ?? '') : '')
    const needed = needsOf(name).map(resultOf)
    const js = condition
      .replace(/needs\.plan\.outputs\.([\w-]+)/g, (_, key: string) => JSON.stringify(output(key)))
      .replace(/needs\.([\w-]+)\.result/g, (_, need: string) => {
        if (!needsOf(name).includes(need)) throw new Error(`${name} reads ${need}, which it does not need`)
        return JSON.stringify(resultOf(need))
      })
      .replace(/needs\.\*\.result/g, JSON.stringify(needed))
      .replace(/github\.event_name/g, JSON.stringify(event))
      .replace(/github\.ref/g, JSON.stringify(ref))
    if (/needs\.|github\./.test(js)) throw new Error(`${name}: cannot evaluate ${condition}`)

    const status = {
      success: () => behind(name).every((n) => resultOf(n) === 'success'),
      failure: () => behind(name).some((n) => resultOf(n) === 'failure'),
      cancelled: () => false,
      always: () => true,
      contains: (list: string[], item: string) => list.includes(item),
    }
    const passes = Boolean(new Function(...Object.keys(status), `return (${js})`)(...Object.values(status)))
    return passes && (/\b(success|failure|cancelled|always)\(\)/.test(js) || status.success())
  }

  Object.keys(jobs).forEach(resultOf)
  return results
}
