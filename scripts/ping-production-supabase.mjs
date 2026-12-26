#!/usr/bin/env node
// CLI over production-supabase.mjs, run by .github/workflows/supabase-keepalive.yml.
import { readFileSync } from 'node:fs'
import { parseLiveDomain } from './live-domain.mjs'
import { pingProduction } from './production-supabase.mjs'

const live = parseLiveDomain(readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8'))
try {
  if (!live.ok) throw new Error(live.reason)
  await pingProduction(live.domain)
  console.log('Production Supabase answered a table read.')
} catch (error) {
  console.error(`::error::${error.message}`)
  process.exitCode = 1
}
