// One real query against production's Supabase project, using only what the
// deployed site already publishes (#1651).
//
// Supabase pauses a Free Plan project after about a week of low DATABASE
// activity, and a paused project's hostname stops resolving. A health endpoint
// or an RPC that touches no table may not count as activity, so this reads a
// table. The anon key ships in the client bundle and RLS answers it with no
// rows, so the query needs no secret and returns nobody's data.
//
// The URL and key are read from the live bundle rather than restated in a
// secret or in this file, so the request always goes to the project the app
// is really using (SEV1 rule: never restate an external identifier).

const SUPABASE_URL = /https:\/\/[a-z0-9]{20}\.supabase\.co/
const ANON_KEY = /sb_publishable_[\w-]+|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/
const REQUEST_TIMEOUT_MS = 20_000

/** @param {string} html @returns {string[]} site-relative paths of the JS the shell loads */
export function shellScripts(html) {
  return [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]))]
}

/**
 * @param {string} domain production domain, from CLAUDE.md's Live line
 * @param {typeof fetch} fetchImpl
 */
export async function readDeployedBackend(domain, fetchImpl = fetch) {
  const text = async (path) => {
    const response = await fetchImpl(`https://${domain}${path}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`https://${domain}${path} answered ${response.status}`)
    return response.text()
  }
  let url
  let key
  for (const path of shellScripts(await text('/'))) {
    const js = await text(path)
    url ??= js.match(SUPABASE_URL)?.[0]
    key ??= js.match(ANON_KEY)?.[0]
    if (url && key) return { url, key }
  }
  throw new Error(`no Supabase ${url ? 'key' : 'URL'} in the JavaScript https://${domain} loads`)
}

/** Reads the `exercises` table and throws unless Postgres answered with rows (RLS makes that zero). */
export async function queryDatabase({ url, key }, fetchImpl = fetch) {
  let response
  try {
    response = await fetchImpl(`${url}/rest/v1/exercises?select=id&limit=1`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error?.cause?.code ?? error?.message ?? String(error)
    throw new Error(`${url} is unreachable (${reason}). A paused project looks like this: resume it at https://supabase.com/dashboard`)
  }
  if (!response.ok) throw new Error(`${url} answered ${response.status} to a table read`)
  if (!Array.isArray(await response.json())) throw new Error(`${url} did not answer a table read with rows`)
}

/** Runs both steps, retrying a blip, and rethrows the last failure. */
export async function pingProduction(domain, { fetchImpl = fetch, attempts = 3, delayMs = 15_000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await queryDatabase(await readDeployedBackend(domain, fetchImpl), fetchImpl)
    } catch (error) {
      if (attempt >= attempts) throw error
      await new Promise((done) => setTimeout(done, delayMs))
    }
  }
}
