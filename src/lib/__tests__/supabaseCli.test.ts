import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'

// #1646: `supabase/setup-cli` floated at `version: latest`, so CLI v3 reached
// `migrate-db` with no commit here. It rejects the `[inbucket]` section in
// supabase/config.toml, `db push` exited, and `deploy-production`, which needs
// that job, was skipped on every master push. PRs stayed green because
// `migrate-db` runs only on master.

const ROOT = resolve(__dirname, '../../..')
const WORKFLOW_DIR = join(ROOT, '.github/workflows')

interface Step {
  uses?: string
  with?: Record<string, unknown>
  run?: string
  env?: Record<string, string>
}
interface Workflow {
  jobs: Record<string, { steps?: Step[] }>
}

/** Every supabase/setup-cli step in every workflow, found rather than listed. */
const setupSteps = readdirSync(WORKFLOW_DIR)
  .filter((file) => /\.ya?ml$/.test(file))
  .flatMap((file) => {
    const workflow = parse(readFileSync(join(WORKFLOW_DIR, file), 'utf-8')) as Workflow
    return Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
      steps
        .filter((step) => step.uses?.startsWith('supabase/setup-cli@'))
        .map((step) => ({ where: `${file} › ${job}`, version: String(step.with?.version ?? 'latest') })),
    )
  })

describe('Supabase CLI in CI (#1646)', () => {
  it('finds the deploy migration and integration jobs', () => {
    expect(setupSteps.map((step) => step.where)).toEqual(
      expect.arrayContaining(['ci.yml › migrate-db', 'integration.yml › supabase-integration']),
    )
  })

  it('pins an exact version everywhere', () => {
    const floating = setupSteps.filter((step) => !/^\d+\.\d+\.\d+$/.test(step.version))
    expect(floating).toEqual([])
  })

  it('uses one version, so the integration run tests the CLI that deploys', () => {
    expect(new Set(setupSteps.map((step) => step.version)).size).toBe(1)
  })

  it('does not use the config section CLI v3 rejects', () => {
    const config = readFileSync(join(ROOT, 'supabase/config.toml'), 'utf-8')
    expect(config).not.toMatch(/^\s*\[inbucket\]/m)
    expect(config).toMatch(/^\s*\[local_smtp\]/m)
  })
})

// #1660: CLI v3 refuses to change a hosted database unless the run is
// confirmed. #1648 was the first merge with new migrations since the CLI was
// pinned to v3, so `migrate-db` stopped there and nothing deployed. A push with
// nothing to apply needs no confirmation, which is why earlier merges passed.
describe('production migrations are confirmed by name (#1660)', () => {
  const ci = parse(readFileSync(join(WORKFLOW_DIR, 'ci.yml'), 'utf-8')) as Workflow
  const push = ci.jobs['migrate-db'].steps?.find((step) => step.run?.includes('supabase db push'))
  const migrations = readdirSync(join(ROOT, 'supabase/migrations'))
    .filter((file) => file.endsWith('.sql'))
    .sort()

  it('passes --yes, since a CI run cannot answer the prompt', () => {
    expect(push?.run).toMatch(/supabase db push .*--yes/)
  })

  it('names the newest migration, so adding one is confirmed in its own pull request', () => {
    expect(migrations.length).toBeGreaterThan(0)
    expect(push?.env?.CONFIRMED_THROUGH).toBe(migrations.at(-1)?.split('_')[0])
  })

  /** Runs the real step with a stand-in CLI that prints its arguments. */
  const runPush = (confirmedThrough: string) =>
    spawnSync('bash', ['-e', '-c', `supabase() { echo "CLI $*"; }\n${push?.run}`], {
      cwd: ROOT,
      encoding: 'utf-8',
      env: { ...process.env, CONFIRMED_THROUGH: confirmedThrough },
    })

  it('pushes when every migration is confirmed', () => {
    const result = runPush(push?.env?.CONFIRMED_THROUGH ?? '')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('CLI db push --linked --include-all --yes')
  })

  it('stops before the CLI when a migration is not confirmed', () => {
    const result = runPush('20250101000000')
    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('CLI db push')
  })
})
