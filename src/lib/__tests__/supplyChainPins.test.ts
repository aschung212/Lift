/**
 * Nothing in CI may run a version nobody chose (#1372, #1434).
 *
 * The production jobs hold the Vercel and Supabase credentials, and two of
 * their tools floated on `latest`. That is a supply-chain hole, and it is also
 * how production stopped deploying on 2026-11-04: a new Supabase CLI refused a
 * section of `supabase/config.toml` that had been renamed, with no commit here
 * to point at. The rule is derived from the workflow files, so a new job or a
 * new action is covered by existing.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(__dirname, '../../..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf-8')

/** Every workflow line that is not a comment. */
const lines = readdirSync(resolve(ROOT, '.github/workflows'))
  .filter(name => name.endsWith('.yml'))
  .flatMap(name => read(`.github/workflows/${name}`).split('\n').map(text => ({ name, text })))
  .filter(({ text }) => !/^\s*#/.test(text))

const matching = (re: RegExp) => lines.filter(({ text }) => re.test(text)).map(({ name, text }) => `${name}: ${text.trim()}`)

describe('CI tool versions', () => {
  it('pins every action to a commit', () => {
    const uses = matching(/\buses:/)
    expect(uses.length).toBeGreaterThan(10)
    expect(uses.filter(line => !/@[0-9a-f]{40}\b/.test(line))).toEqual([])
  })

  it('runs no tool at a floating version', () => {
    expect(matching(/@latest\b|\bversion:\s*['"]?latest\b/)).toEqual([])
    const globals = matching(/npm (?:install|i) (?:-g|--global)/)
    expect(globals.length).toBeGreaterThan(0)
    expect(globals.filter(line => !/@\d+\.\d+\.\d+(?:\s|$)/.test(line))).toEqual([])
  })
})

describe('Dependabot', () => {
  it('waits before proposing a release that would merge itself', () => {
    const ecosystems = read('.github/dependabot.yml').split('- package-ecosystem:').slice(1)
    expect(ecosystems.length).toBeGreaterThan(1)
    for (const ecosystem of ecosystems) {
      expect(Number(/cooldown:\s+default-days:\s*(\d+)/.exec(ecosystem)?.[1])).toBeGreaterThanOrEqual(3)
    }
  })

  it('auto-merges by who opened the pull request, not by who triggered the run', () => {
    const workflow = read('.github/workflows/dependabot-auto-merge.yml')
    expect(workflow).toContain("if: github.event.pull_request.user.login == 'dependabot[bot]'")
    expect(workflow).not.toMatch(/if:.*github\.actor/)
  })
})
