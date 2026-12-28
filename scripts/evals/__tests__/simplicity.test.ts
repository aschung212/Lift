import { describe, expect, it } from 'vitest'
import { appFiles, scoreFile, scoreScript } from '../simplicity.mjs'

describe('simplicity score', () => {
  it('ignores comments, layout and punctuation', () => {
    const plain = scoreScript('const a = [1, 2]; if (a) { b(a) }')
    const spread = scoreScript('// why\nconst a = [\n  1,\n  2,\n]\n\n/* and why */\nif (a) {\n  b(a)\n}\n')
    expect(spread.parts).toBe(plain.parts)
    expect(scoreFile('x.css', '/* note */ .a { color: red }').parts).toBe(scoreFile('x.css', '.a{color:red}').parts)
  })

  it('charges branches to the innermost function', () => {
    const { branches, functions } = scoreScript('function outer() { if (a) b(); const inner = () => c ? 1 : d ?? 2 }')
    expect(branches).toBe(3)
    expect(functions.map(f => [f.name, f.branches])).toEqual([['outer', 1], ['inner', 2]])
  })

  it('reads all three blocks of a component, and gives lines in the file', () => {
    const code = '<template>\n<p v-if="a">{{ b }}</p>\n</template>\n<script setup lang="ts">\nfunction f() { return a && b }\n</script>\n<style>.a { color: red }</style>'
    const score = scoreFile('x.vue', code)
    expect(score.branches).toBe(2)
    expect(score.functions[0].line).toBe(5)
    expect(score.parts).toBeGreaterThan(scoreFile('x.vue', code.replace(/<style>.*/, '')).parts)
  })

  it('covers the app and leaves out tests and generated types', () => {
    const files = appFiles()
    expect(files).toContain('src/App.vue')
    expect(files).toContain('src/index.css')
    expect(files.filter(f => /__tests__|database\.types/.test(f))).toEqual([])
  })
})
