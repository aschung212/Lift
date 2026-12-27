import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// A merge must be live within five minutes (#1678). Two things made it slower:
// the checks ran one after another, and a merge waited for the previous merge's
// whole run. Runs now overlap, so the two jobs that change production must take
// turns and must not put an older commit over a newer one.

const ROOT = resolve(__dirname, '../../..')

interface Step {
  id?: string
  if?: string
  run?: string
}
interface Job {
  needs?: string | string[]
  concurrency?: { group: string; queue?: string; 'cancel-in-progress'?: boolean }
  steps?: Step[]
}
const workflow = parse(readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8')) as {
  concurrency: { group: string }
  jobs: Record<string, Job>
}
const { jobs } = workflow

const needsOf = (name: string): string[] => [jobs[name].needs ?? []].flat()

/** How many jobs run one after another, ending with this one. */
const depth = (name: string): number => 1 + Math.max(0, ...needsOf(name).map(depth))

const step = (job: string, id: string): Step => {
  const found = jobs[job].steps?.find((s) => s.id === id)
  if (!found) throw new Error(`${job} has no step "${id}"`)
  return found
}

/** Runs a workflow step with stand-in commands and returns what it output. */
function runStep(script: string | undefined, stubs: string): string {
  const result = spawnSync('bash', ['-e', '-c', `GITHUB_OUTPUT=$(mktemp)\n${stubs}\n${script}\ncat "$GITHUB_OUTPUT"; rm "$GITHUB_OUTPUT"`], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_REPOSITORY: 'owner/repo',
      GITHUB_RUN_NUMBER: '10',
      GITHUB_RUN_ID: '1',
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_REF_NAME: 'master',
    },
  })
  expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

describe('the path from merge to live is short', () => {
  it('starts every slow check at once', () => {
    for (const name of ['lint', 'typecheck', 'test', 'e2e']) {
      expect(needsOf(name), `${name} waits for another job`).toEqual([])
    }
  })

  it('deploys after three waits: checks, coverage, migration', () => {
    expect(depth('deploy-production')).toBe(4)
  })

  it('still deploys only after every check', () => {
    const behind = (name: string): string[] => needsOf(name).flatMap((n) => [n, ...behind(n)])
    expect(behind('deploy-production')).toEqual(
      expect.arrayContaining(['lint', 'typecheck', 'test', 'build-and-test', 'e2e', 'migrate-db']),
    )
  })

  it('does not make one merge wait for another', () => {
    expect(workflow.concurrency.group).toContain("github.ref == 'refs/heads/master' && github.sha")
  })
})

describe('overlapping runs change production one at a time', () => {
  it.each(['migrate-db', 'deploy-production'])('%s waits its turn and is never dropped', (name) => {
    const { concurrency } = jobs[name]
    expect(concurrency?.group).toBeTruthy()
    // A group that names the commit or the run would not be shared.
    expect(concurrency?.group).not.toContain('${{')
    expect(concurrency?.queue).toBe('max')
    expect(concurrency?.['cancel-in-progress']).toBeFalsy()
  })

  describe('a migration already covered by a newer merge', () => {
    const { run } = step('migrate-db', 'newer')
    const gh = (conclusion: string) =>
      `gh() { case "$2" in *workflows/ci.yml*) echo 77;; *runs/77/jobs*) echo "${conclusion}";; *) return 1;; esac; }`

    it('is skipped once the newer run has migrated', () => {
      expect(runStep(run, gh('success'))).toContain('migrated=true')
    })

    it.each(['failure', 'null', ''])('is pushed when the newer run ended "%s"', (conclusion) => {
      expect(runStep(run, gh(conclusion))).toContain('migrated=false')
    })

    it('is pushed when GitHub cannot be asked', () => {
      expect(runStep(run, 'gh() { return 1; }')).toContain('migrated=false')
    })

    it('gates the push', () => {
      const push = jobs['migrate-db'].steps?.find((s) => s.run?.includes('supabase db push'))
      expect(push?.if).toBe("steps.newer.outputs.migrated != 'true'")
    })
  })

  describe('a deploy that would replace a newer one', () => {
    const { run } = step('deploy-production', 'live')
    const stubs = (verdict: string) =>
      `curl() { echo '{"commit":"${'b'.repeat(40)}"}'; }
       jq() { echo ${'b'.repeat(40)}; }
       node() { case "$1" in *read-live-domain*) echo example.test;; *) echo ${verdict};; esac; }`

    it('is skipped when the live commit contains this one', () => {
      expect(runStep(run, stubs('superseded'))).toContain('newer=true')
    })

    it.each(['match', 'behind', 'unrelated', 'unknown'])('goes ahead on "%s"', (verdict) => {
      expect(runStep(run, stubs(verdict))).toContain('newer=false')
    })

    it('goes ahead when production cannot be reached', () => {
      const down = `${stubs('superseded')}\ncurl() { return 1; }\njq() { cat; }`
      expect(runStep(run, down)).toContain('newer=false')
    })

    it('gates the upload', () => {
      const upload = jobs['deploy-production'].steps?.find((s) => s.run?.includes('vercel deploy'))
      expect(upload?.if).toContain("steps.live.outputs.newer != 'true'")
    })
  })
})
