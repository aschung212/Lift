import { describe, expect, it } from 'vitest'
import { median, score } from '../deploy-time.mjs'

const at = (s) => new Date(Date.UTC(2026, 0, 1) + s * 1000).toISOString()
const job = (name, from, to, { conclusion = 'success', steps = [{ name: 'work', conclusion: 'success' }] } = {}) =>
  ({ name, started_at: at(from), completed_at: at(to), conclusion, steps })
const upload = (conclusion) => [{ name: 'Deploy prebuilt output to production', conclusion }]
const run = { created_at: at(0), conclusion: 'success' }

describe('score', () => {
  it('times the merge and names the jobs that decided it', () => {
    const jobs = [
      job('lint', 5, 20),
      job('e2e', 5, 100),
      job('ratchet-baseline', 105, 111),
      job('migrate-db', 108, 120),
      job('deploy-production', 130, 170, { steps: upload('success') }),
      job('smoke-test-production', 180, 190),
    ]
    expect(score(run, jobs)).toEqual({ total: 170, path: 'e2e 95 (+5) > migrate-db 12 (+8) > deploy-production 40 (+10)' })
  })

  it('leaves out a merge with nothing to deploy', () => {
    expect(score(run, [job('deploy-production', 130, 140, { steps: upload('skipped') })])).toBeNull()
  })

  it('counts a merge that never went live as the slowest, not as missing', () => {
    const stuck = [job('deploy-production', 900, 900, { conclusion: 'skipped', steps: [] })]
    expect(score({ ...run, conclusion: 'cancelled' }, stuck)).toEqual({ total: Infinity, path: 'run ended "cancelled"' })
  })
})

it('median', () => expect(median([5, Infinity, 1])).toBe(5))
