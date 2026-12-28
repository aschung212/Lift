import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { jobs, needsOf, simulate, workflow, type Result, type Step } from './ciGraph'

// A merge must be live within five minutes (#1678), and is usually live in about
// one (#1693), because the checks its pull request passed on the same files are
// not run again. Runs overlap, so the two jobs that change production must take
// turns and must not put an older commit over a newer one.

const ROOT = resolve(__dirname, '../../..')
const CHECKS = ['lint', 'typecheck', 'test', 'build-and-test', 'e2e']
const TESTED = { 'tested-run': '42', migrated: 'true' }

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

describe('a merge whose pull request passed on the same files', () => {
  it('goes from the plan straight to the deploy', () => {
    const results = simulate({ plan: TESTED })
    for (const name of [...CHECKS, 'migrate-db']) expect(results[name], name).toBe('skipped')
    for (const name of ['deploy-production', 'smoke-test-production', 'notify-deploy']) expect(results[name], name).toBe('success')
    expect(results['notify-failure']).toBe('skipped')
  })

  it('still migrates first when production lacks a migration', () => {
    const plan = { ...TESTED, migrated: 'false' }
    expect(simulate({ plan })).toMatchObject({ 'migrate-db': 'success', 'deploy-production': 'success' })
    expect(simulate({ plan, ends: { 'migrate-db': 'failure' } })).toMatchObject({
      'deploy-production': 'skipped',
      'notify-deploy': 'skipped',
      'notify-failure': 'success',
    })
  })

  it('still records the sizes and coverage later pull requests compare with', () => {
    expect(simulate({ plan: TESTED })['ratchet-baseline']).toBe('success')
    const download = jobs['ratchet-baseline'].steps?.find((s) => s.uses?.includes('download-artifact'))
    const upload = jobs['build-and-test'].steps?.find((s) => s.with?.name === download?.with?.name)
    expect(download?.with?.['run-id']).toBe('${{ needs.plan.outputs.tested-run || github.run_id }}')
    expect(upload, 'build-and-test uploads what ratchet-baseline reads').toBeDefined()
    expect(upload?.if, 'on pull requests too').toBeUndefined()
  })
})

describe('every other merge', () => {
  const untested = { migrated: 'true' }

  it('starts every slow check at once, right after the plan', () => {
    for (const name of ['lint', 'typecheck', 'test', 'e2e']) expect(needsOf(name), name).toEqual(['plan'])
  })

  it('deploys once every check passed', () => {
    const results = simulate({ plan: untested })
    for (const name of [...CHECKS, 'deploy-production', 'notify-deploy']) expect(results[name], name).toBe('success')
  })

  it('runs the checks and the migration when the plan could not be made', () => {
    const results = simulate({ plan: TESTED, ends: { plan: 'failure' } })
    for (const name of [...CHECKS, 'migrate-db', 'deploy-production']) expect(results[name], name).toBe('success')
  })

  // A job that runs out of time ends "cancelled". #1685 went unreported that way.
  it.each(CHECKS.flatMap((name) => (['failure', 'cancelled'] as Result[]).map((end) => [name, end] as const)))(
    'does not deploy, and says so, when %s ends "%s"',
    (name, end) => {
      expect(simulate({ plan: untested, ends: { [name]: end } })).toMatchObject({
        'migrate-db': 'skipped',
        'deploy-production': 'skipped',
        'notify-deploy': 'skipped',
        'notify-failure': 'success',
      })
    },
  )

  it('does not wait for another merge', () => {
    expect(workflow.concurrency.group).toContain("github.ref == 'refs/heads/master' && github.sha")
  })
})

describe('a pull request', () => {
  it('runs every check, and nothing that touches production', () => {
    const results = simulate({ event: 'pull_request' })
    for (const name of CHECKS) expect(results[name], name).toBe('success')
    for (const name of ['plan', 'migrate-db', 'deploy-production', 'ratchet-baseline', 'notify-deploy', 'notify-failure']) {
      expect(results[name], name).toBe('skipped')
    }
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
       jq() { cat > /dev/null; echo ${'b'.repeat(40)}; }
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
