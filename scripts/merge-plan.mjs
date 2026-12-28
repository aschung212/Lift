// What a merge to master can skip on its way to production (#1693).
//
//   tested_run=<id>   the pull request's CI run that already passed on exactly
//                     these files, so the checks need not run again
//   migrated=true     production already has every migration in this commit
//
// Run by ci.yml's `plan` job. Each answer needs proof. Anything missing, odd or
// unreachable leaves it out, and that work is then done as usual.

import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const SHA = /^[0-9a-f]{40}$/

const gitIn = (cwd) => (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const succeeds = (git, ...args) => {
  try {
    git(...args)
    return true
  } catch {
    return false
  }
}

/**
 * The pull request is read from the squash commit's title, "… (#123)", and
 * believed only if GitHub says that it merged as this commit.
 *
 * Its CI ran on the branch merged into master. That is this commit's code when
 * the branch already contained the commit below this one and the files match.
 */
export function testedRun(sha, api, cwd) {
  const git = gitIn(cwd)
  const number = /\(#(\d+)\)$/.exec(git('log', '-1', '--format=%s', sha))?.[1]
  if (!number) return null
  const pull = api(`pulls/${number}`)
  const head = pull.head?.sha
  if (pull.merge_commit_sha !== sha || !SHA.test(head)) return null

  git('fetch', '--quiet', 'origin', `refs/pull/${number}/head`)
  if (git('rev-parse', `${head}^{tree}`) !== git('rev-parse', `${sha}^{tree}`)) return null
  if (!succeeds(git, 'merge-base', '--is-ancestor', `${sha}^`, head)) return null

  // Newest first. A later run that failed or is still going outweighs a pass.
  const [run] = api(`actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`).workflow_runs
  return run?.head_sha === head && run.conclusion === 'success' ? run.id : null
}

/**
 * Production only ever gets a commit after its migrations, so the ones in the
 * live commit are applied. This commit has nothing to add if it has the same.
 */
export function isMigrated(sha, live, cwd) {
  const git = gitIn(cwd)
  return (
    SHA.test(live) &&
    succeeds(git, 'merge-base', '--is-ancestor', live, sha) &&
    succeeds(git, 'diff', '--quiet', live, sha, '--', 'supabase/migrations')
  )
}

function attempt(question, ask) {
  try {
    return ask()
  } catch (error) {
    console.error(`${question}: could not tell, so no. ${error.message}`)
    return null
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [sha, live = ''] = process.argv.slice(2)
  const api = (path) =>
    JSON.parse(execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${path}`], { encoding: 'utf8' }))
  console.log(`tested_run=${attempt('Already tested', () => testedRun(sha, api)) ?? ''}`)
  console.log(`migrated=${attempt('Already migrated', () => isMigrated(sha, live)) ?? false}`)
}
