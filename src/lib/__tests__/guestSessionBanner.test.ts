/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

/**
 * A guest has no session to expire (#1558). `ensureFreshSession` raises
 * `authNeedsReauth` after the sign-out a refused refresh causes, so the flag can
 * still be up when the lifter continues as a guest, and the banner's button then
 * just ended guest mode. Read from source because no test mounts App.vue.
 */
describe('Session expired banner', () => {
  const app = readFileSync(resolve(__dirname, '../../App.vue'), 'utf-8')

  it('is hidden from guests', () => {
    const banners = [...app.matchAll(/<div v-if="([^"]*authNeedsReauth[^"]*)"/g)].map(m => m[1])
    expect(banners).toEqual(['authNeedsReauth && !isGuest'])
  })
})
