import { describe, it, expect } from 'vitest'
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
