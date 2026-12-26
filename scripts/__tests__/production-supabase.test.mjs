import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'
import { parseLiveDomain } from '../live-domain.mjs'
import { pingProduction, readDeployedBackend, shellScripts } from '../production-supabase.mjs'

const ROOT = resolve(__dirname, '../..')
const DOMAIN = 'app.test'
const URL_ = 'https://abcdefghijklmnopqrst.supabase.co'
const KEY = 'eyJhbGciOi.eyJyb2xlIjo.c2ln'
const SHELL = '<link rel="modulepreload" href="/assets/vendor-1.js"><script type="module" src="/assets/index-2.js"></script>'

/** A site whose entry chunk carries the backend, plus a scripted database. */
function fakeFetch(database, { entry = `x="${URL_}",y="${KEY}"` } = {}) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url: String(url), init })
    if (url === `https://${DOMAIN}/`) return new Response(SHELL)
    if (url === `https://${DOMAIN}/assets/vendor-1.js`) return new Response('vendor')
    if (url === `https://${DOMAIN}/assets/index-2.js`) return new Response(entry)
    if (String(url).startsWith(URL_)) return database(calls)
    throw new Error(`unexpected request: ${url}`)
  }
  return { impl, calls, queries: () => calls.filter((c) => c.url.startsWith(URL_)) }
}
const ping = (fake, attempts = 1) => pingProduction(DOMAIN, { fetchImpl: fake.impl, attempts, delayMs: 0 })

describe('production Supabase ping', () => {
  it('finds the scripts the shell loads', () => {
    expect(shellScripts(SHELL)).toEqual(['/assets/vendor-1.js', '/assets/index-2.js'])
  })

  it('reads a real table in the project the site is using, with its own key', async () => {
    const fake = fakeFetch(() => Response.json([]))
    await ping(fake)
    const [query] = fake.queries()
    // A health check or a table-free RPC may not count as database activity.
    expect(query.url).toMatch(/\/rest\/v1\/exercises\?/)
    expect(query.init.headers.apikey).toBe(KEY)
  })

  it('says a project whose hostname does not resolve may be paused', async () => {
    const fake = fakeFetch(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    })
    await expect(ping(fake)).rejects.toThrow(/ENOTFOUND.*paused project/)
  })

  it.each([
    ['an error status', () => new Response('{}', { status: 540 })],
    ['a body that is not rows', () => Response.json({ message: 'paused' })],
  ])('fails on %s', async (_name, database) => {
    await expect(ping(fakeFetch(database))).rejects.toThrow()
  })

  it('fails when the bundle names no backend', async () => {
    const fake = fakeFetch(() => Response.json([]), { entry: 'nothing here' })
    await expect(readDeployedBackend(DOMAIN, fake.impl)).rejects.toThrow(/no Supabase URL/)
  })

  it('rides out a blip and stops once answered', async () => {
    let tries = 0
    const fake = fakeFetch(() => (++tries === 1 ? new Response('', { status: 503 }) : Response.json([])))
    await ping(fake, 3)
    expect(fake.queries()).toHaveLength(2)
  })
})

describe('keep-alive workflow', () => {
  const workflow = parse(readFileSync(resolve(ROOT, '.github/workflows/supabase-keepalive.yml'), 'utf8'))
  const job = workflow.jobs.ping

  it('runs a few times a day', () => {
    const hours = workflow.on.schedule[0].cron.split(' ')[1].split(',')
    expect(hours.length).toBeGreaterThanOrEqual(3)
  })

  it('runs the ping, reports its failure, and holds only read access', () => {
    expect(job.steps.map((s) => s.run)).toContain('node scripts/ping-production-supabase.mjs')
    expect(job.steps.find((s) => s.name === 'Notify Slack').if).toBe('failure()')
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(job['timeout-minutes']).toBeGreaterThan(0)
  })

  it('can read the production domain it pings', () => {
    expect(parseLiveDomain(readFileSync(resolve(ROOT, 'CLAUDE.md'), 'utf8')).ok).toBe(true)
  })
})
