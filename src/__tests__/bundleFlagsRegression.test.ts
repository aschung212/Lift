import { describe, it, expect } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()

/**
 * `vite.config.js` compiles Vue's Options API out of the bundle. With the flag
 * off, Vue ignores `data`, `methods`, `computed`, mixins and the other options
 * without an error in production, so a component written that way would render
 * empty in the shipped app while passing under vitest, which keeps the API.
 */
describe('Vue Options API is compiled out', () => {
  const components = globSync('src/**/*.vue', { cwd: root })

  it('sets the build flag', () => {
    const config = readFileSync(resolve(root, 'vite.config.js'), 'utf-8')
    expect(config).toMatch(/^\s*__VUE_OPTIONS_API__: 'false',$/m)
  })

  it('finds the components to check', () => {
    expect(components.length).toBeGreaterThan(20)
  })

  it('has no component that needs it', () => {
    const offenders = components.filter((file) => {
      const source = readFileSync(resolve(root, file), 'utf-8')
      // A plain `<script>` beside the setup one may export types; only a
      // default export can carry component options.
      const optionsExport = /^export default\b/m.test(source)
      const hasSetup = /^<script\b[^>]*\bsetup\b/m.test(source)
      return !hasSetup || optionsExport || /\bdefineOptions\(/.test(source)
    })
    expect(offenders).toEqual([])
  })

  it('installs no app-wide mixin', () => {
    const offenders = globSync('src/**/*.{ts,vue}', { cwd: root })
      .filter((file) => !file.includes('__tests__'))
      .filter((file) => /\.mixin\(/.test(readFileSync(resolve(root, file), 'utf-8')))
    expect(offenders).toEqual([])
  })
})

/**
 * Vite 8 minifies CSS with Lightning CSS by default. It dropped every standard
 * `backdrop-filter` that sits beside its `-webkit-` twin, which removes the
 * glass blur in Chrome and Firefox and fails no other test.
 */
describe('CSS minifier', () => {
  it('stays on esbuild', () => {
    const config = readFileSync(resolve(root, 'vite.config.js'), 'utf-8')
    expect(config).toMatch(/^\s*cssMinify: 'esbuild',$/m)
  })
})
