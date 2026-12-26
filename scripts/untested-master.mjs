// Has the newest merge on master had a CI run? Prints `tested` or `untested`.
// Used by .github/workflows/deploy-untested-master.yml.

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * `commits` is master's history, newest first; `runShas` the commits CI ran on,
 * whatever the result. A failed run is not retried: it has already been reported.
 *
 * The coverage bookkeeping commit says [skip ci], so it never has a run and does
 * not need one. A run on it still covers the merge below it.
 */
export function isUntested(commits, runShas) {
  const ran = new Set(runShas)
  for (const { sha, message } of commits) {
    if (ran.has(sha)) return false
    if (!message.includes('[skip ci]')) return true
  }
  return false
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [commits, runShas] = process.argv.slice(2, 4).map(path => JSON.parse(readFileSync(path, 'utf-8')))
  console.log(isUntested(commits, runShas) ? 'untested' : 'tested')
}
