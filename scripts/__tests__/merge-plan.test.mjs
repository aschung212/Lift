import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isMigrated, testedRun } from '../merge-plan.mjs'

// Real repositories: `origin` holds the pull requests, `checkout` is master.
const root = mkdtempSync(join(tmpdir(), 'merge-plan-'))
const origin = join(root, 'origin')
const checkout = join(root, 'checkout')
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, encoding: 'utf8' }).trim()

function commit(message, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(origin, path, '..'), { recursive: true })
    writeFileSync(join(origin, path), text)
  }
  git(origin, 'add', '-A')
  git(origin, 'commit', '--quiet', '--no-verify', '-m', message)
  return git(origin, 'rev-parse', 'HEAD')
}

/** Opens pull request `number` from `base`, and squashes it onto master. */
function merge(number, base, files) {
  git(origin, 'checkout', '--quiet', '--detach', base)
  const head = commit('work', files)
  git(origin, 'update-ref', `refs/pull/${number}/head`, head)
  git(origin, 'checkout', '--quiet', 'master')
  git(origin, 'checkout', head, '--', ...Object.keys(files))
  return { number, head, sha: commit(`feat: something (closes #1) (#${number})`, files) }
}

let first, upToDate, behind, migration
beforeAll(() => {
  git(root, 'init', '--quiet', '-b', 'master', origin)
  first = commit('first', { 'a.txt': 'a', 'supabase/migrations/1.sql': 'one' })
  upToDate = merge(7, first, { 'b.txt': 'b' })
  // Branched before #7 merged, so its CI may never have seen b.txt.
  behind = merge(8, first, { 'c.txt': 'c' })
  migration = merge(9, behind.sha, { 'supabase/migrations/2.sql': 'two' })
  git(root, 'clone', '--quiet', origin, checkout)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Answers as GitHub would for one merged pull request. */
const github = ({ number, head, sha }, { conclusion = 'success', mergedAs = sha, runHead = head } = {}) => (path) => {
  if (path === `pulls/${number}`) return { merge_commit_sha: mergedAs, head: { sha: head } }
  if (path.includes(`head_sha=${head}`)) return { workflow_runs: conclusion ? [{ id: 42, head_sha: runHead, conclusion }] : [] }
  throw new Error(`unexpected request: ${path}`)
}

describe('testedRun', () => {
  it('finds the run that passed on exactly these files', () => {
    expect(testedRun(upToDate.sha, github(upToDate), checkout)).toBe(42)
  })

  it('wants the checks again when master had moved on', () => {
    expect(testedRun(behind.sha, github(behind), checkout)).toBeNull()
  })

  it.each(['failure', 'cancelled', null])('wants the checks again when the newest run is "%s"', (conclusion) => {
    expect(testedRun(upToDate.sha, github(upToDate, { conclusion }), checkout)).toBeNull()
  })

  it('does not believe a title GitHub does not confirm', () => {
    expect(testedRun(upToDate.sha, github(upToDate, { mergedAs: behind.sha }), checkout)).toBeNull()
  })

  it('does not accept a run of another commit', () => {
    expect(testedRun(upToDate.sha, github(upToDate, { runHead: behind.head }), checkout)).toBeNull()
  })

  it('wants the checks for a commit that came from no pull request', () => {
    expect(testedRun(first, () => { throw new Error('asked GitHub') }, checkout)).toBeNull()
  })
})

describe('isMigrated', () => {
  it('is true when the live commit has the same migrations', () => {
    expect(isMigrated(behind.sha, first, checkout)).toBe(true)
  })

  it('is false when this merge, or one waiting before it, adds a migration', () => {
    expect(isMigrated(migration.sha, behind.sha, checkout)).toBe(false)
    expect(isMigrated(migration.sha, first, checkout)).toBe(false)
  })

  it('is false when production is ahead, unreadable or somewhere else', () => {
    expect(isMigrated(first, behind.sha, checkout)).toBe(false)
    expect(isMigrated(behind.sha, '', checkout)).toBe(false)
    expect(isMigrated(behind.sha, 'f'.repeat(40), checkout)).toBe(false)
    expect(isMigrated(behind.sha, '--output=x', checkout)).toBe(false)
  })
})
