#!/usr/bin/env node
/**
 * How long the latest merges took to go live, newest first.
 *
 *   npm run eval:deploy             the last 10
 *   npm run eval:deploy -- 25       the last 25
 *
 * From the push to master until the deploy job finished, read off GitHub with
 * the `gh` CLI. The last column is the chain of jobs that decided the time: how
 * long each ran, after how long a wait. "never" is a merge whose own run did not
 * deploy it. Merges that touch nothing deployable are left out.
 */
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const seconds = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 1000)
const ran = (job) => job.conclusion === 'success' && job.steps.length > 0

/** The jobs that decided when `last` could start, each the latest to finish before the next began. */
export function chain(jobs, last) {
  const before = jobs
    .filter((job) => job !== last && ran(job) && job.name !== 'ratchet-baseline' && Date.parse(job.completed_at) <= Date.parse(last.started_at))
    .sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at))[0]
  return before ? [...chain(jobs, before), last] : [last]
}

/** `null` for a merge that had nothing to deploy. */
export function score(run, jobs) {
  const deploy = jobs.find((job) => job.name === 'deploy-production')
  if (!deploy || !ran(deploy)) return { total: Infinity, path: `run ended "${run.conclusion}"` }
  const uploaded = deploy.steps.some((step) => step.name.startsWith('Deploy prebuilt') && step.conclusion === 'success')
  if (!uploaded) return null
  let from = run.created_at
  const path = chain(jobs, deploy).map((job) => {
    const text = `${job.name} ${seconds(job.started_at, job.completed_at)} (+${seconds(from, job.started_at)})`
    from = job.completed_at
    return text
  })
  return { total: seconds(run.created_at, deploy.completed_at), path: path.join(' > ') }
}

export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = Number(process.argv[2] ?? 10)
  const api = (path) =>
    JSON.parse(execFileSync('gh', ['api', `repos/{owner}/{repo}/actions/${path}`], { encoding: 'utf8', maxBuffer: 1e8 }))
  const totals = []
  for (const run of api('workflows/ci.yml/runs?branch=master&status=completed&per_page=100').workflow_runs) {
    if (totals.length === count) break
    if (run.event === 'pull_request') continue
    const result = score(run, api(`runs/${run.id}/jobs?per_page=100`).jobs)
    if (!result) continue
    totals.push(result.total)
    const total = Number.isFinite(result.total) ? `${result.total} s` : 'never'
    console.log(`${run.head_sha.slice(0, 7)}  ${total.padStart(6)}  ${result.path}`)
  }
  console.log(`\nMedian of ${totals.length}: ${median(totals)} s. Slowest: ${Math.max(...totals)} s.`)
}
