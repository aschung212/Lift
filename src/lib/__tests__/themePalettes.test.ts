/**
 * Every palette is written once, in src/themes/<id>.css, and index.css imports
 * them all.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'fs'
import { resolve } from 'path'
import { THEMES } from '../themes'

const THEME_IDS = THEMES.map(t => t.id)
const SRC = resolve(__dirname, '../..')
const fileFor = (id: string) => resolve(SRC, `themes/${id}.css`)

describe('Theme CSS files', () => {
  it('all 10 theme files exist', () => {
    for (const id of THEME_IDS) {
      expect(existsSync(fileFor(id)), `Missing theme file: ${id}.css`).toBe(true)
    }
  })

  it('the main stylesheet imports every palette, so no theme starts without colors', () => {
    const css = readFileSync(resolve(SRC, 'index.css'), 'utf8')
    for (const id of THEME_IDS) expect(css).toContain(`@import './themes/${id}.css';`)
    expect(css).not.toContain('[data-theme="')
  })

  it('each theme has both dark and light mode rules', () => {
    for (const id of THEME_IDS) {
      const css = readFileSync(fileFor(id), 'utf8')
      expect(css).toContain(`[data-theme="${id}"][data-mode="dark"]`)
      expect(css).toContain(`[data-theme="${id}"][data-mode="light"]`)
    }
  })

  it('each theme defines all required CSS custom properties', () => {
    const requiredVars = [
      '--bg-primary', '--bg-secondary', '--bg-elevated', '--bg-hover',
      '--border', '--border-strong',
      '--text-primary', '--text-secondary', '--text-muted',
      '--accent', '--accent-hover', '--accent-subtle',
      '--danger', '--danger-subtle', '--success', '--success-subtle',
      '--shadow', '--shadow-sm',
      '--glass-fill', '--glass-edge', '--glass-shine', '--glass-bar', '--glass-overlay',
      '--pr', '--pr-subtle', '--text-on-accent', '--mesh',
    ]

    for (const id of THEME_IDS) {
      const css = readFileSync(fileFor(id), 'utf8')
      for (const v of requiredVars) {
        // Each var should appear twice (dark + light)
        const count = (css.match(new RegExp(v.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'g')) || []).length
        expect(count, `${id}.css missing ${v}`).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it('no palette is written in a second file', () => {
    for (const id of THEME_IDS) {
      const css = readFileSync(fileFor(id), 'utf8')
      for (const otherId of THEME_IDS) {
        if (otherId === id) continue
        expect(css).not.toContain(`[data-theme="${otherId}"]`)
      }
    }
  })
})
