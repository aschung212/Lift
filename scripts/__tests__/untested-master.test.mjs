import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isUntested } from '../untested-master.mjs'

const merge = sha => ({ sha, message: 'chore(deps): bump something' })
const bookkeeping = sha => ({ sha, message: 'chore: ratchet coverage baseline [skip ci]' })

describe('isUntested', () => {
  it('finds a merge that started no run', () => {
    expect(isUntested([merge('b'), merge('a')], ['a'])).toBe(true)
  })

  it('looks past the coverage commit, which never has a run', () => {
    expect(isUntested([bookkeeping('c'), merge('b')], ['b'])).toBe(false)
    expect(isUntested([bookkeeping('c'), merge('b')], ['a'])).toBe(true)
  })

  it('does not start a second run once one has started', () => {
    expect(isUntested([merge('b'), merge('a')], ['b'])).toBe(false)
    // The run it starts is recorded against the newest commit.
    expect(isUntested([bookkeeping('c'), merge('b')], ['c'])).toBe(false)
  })
})

describe('a dispatched CI run', () => {
  const ci = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/ci.yml'), 'utf-8')

  it('is accepted, and no job is limited to pushes', () => {
    expect(ci).toMatch(/^ {2}workflow_dispatch:/m)
    expect(ci).not.toContain("github.event_name == 'push'")
  })
})
