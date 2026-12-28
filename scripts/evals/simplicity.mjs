#!/usr/bin/env node
/**
 * How much code there is to understand, not counting comments, layout or
 * punctuation, so reformatting or shortening a comment changes nothing.
 *
 *   npm run eval:simplicity
 *   npm run eval:simplicity -- --list   # what to look at next
 *
 * Parts:    names, values and keywords in scripts, templates and styles.
 * Branches: places the script or template can go two ways.
 * Knotted:  functions with more than MAX_BRANCHES of them.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const MAX_BRANCHES = 15
const WORD = /[\w$-]+/g

const TWO_WAY = new Set([
  ts.SyntaxKind.IfStatement, ts.SyntaxKind.ConditionalExpression, ts.SyntaxKind.CaseClause, ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForInStatement, ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
])

export function scoreScript(code, file = 'x.ts') {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const functions = []
  let parts = 0
  let branches = 0
  const walk = (node, owner) => {
    if (ts.isFunctionLike(node) && node.body) {
      const name = node.name?.getText() ?? node.parent.name?.getText?.() ?? '(anonymous)'
      owner = { name, file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, branches: 0 }
      functions.push(owner)
    }
    if (TWO_WAY.has(node.kind)) {
      branches++
      if (owner) owner.branches++
    }
    let leaf = true
    ts.forEachChild(node, child => { leaf = false; walk(child, owner) })
    if (leaf && node.kind !== ts.SyntaxKind.EndOfFileToken) parts++
  }
  walk(source, null)
  return { parts, branches, functions }
}

const words = text => (text.match(WORD) ?? []).length
const styleParts = css => words(css.replace(/\/\*[\s\S]*?\*\//g, ''))

export function scoreFile(file, code) {
  if (file.endsWith('.css')) return { parts: styleParts(code), branches: 0, functions: [] }
  if (!file.endsWith('.vue')) return scoreScript(code, file)
  const { descriptor } = parse(code)
  const script = scoreScript(descriptor.scriptSetup?.content ?? '', file)
  const template = (descriptor.template?.content ?? '').replace(/<!--[\s\S]*?-->/g, '')
  const offset = (descriptor.scriptSetup?.loc.start.line ?? 1) - 1
  return {
    parts: script.parts + words(template) + descriptor.styles.reduce((sum, s) => sum + styleParts(s.content), 0),
    branches: script.branches + (template.match(/\sv-(?:if|else-if|for)=|&&|\|\||\?\?|\s\?\s/g) ?? []).length,
    functions: script.functions.map(f => ({ ...f, line: f.line + offset })),
  }
}

/** The app's own code: no tests, no scripts that run outside it, nothing generated. */
export function appFiles() {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(f => /\.(ts|vue|css)$/.test(f) && !/__tests__|\.typecheck\.ts$|database\.types\.ts$/.test(f))
}

export function simplicity() {
  const total = { parts: 0, branches: 0, knotted: [], files: [] }
  for (const file of appFiles()) {
    let code
    try { code = readFileSync(file, 'utf8') } catch { continue } // deleted, not yet committed
    const score = scoreFile(file, code)
    total.parts += score.parts
    total.branches += score.branches
    total.knotted.push(...score.functions.filter(f => f.branches > MAX_BRANCHES))
    total.files.push({ file, parts: score.parts })
  }
  total.knotted.sort((a, b) => b.branches - a.branches)
  total.files.sort((a, b) => b.parts - a.parts)
  return total
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parts, branches, knotted, files } = simplicity()
  console.log(`Parts ${parts}  Branches ${branches}  Knotted functions ${knotted.length}`)
  if (process.argv.includes('--list')) {
    for (const f of knotted) console.log(`${String(f.branches).padStart(4)}  ${f.name}  ${f.file}:${f.line}`)
    for (const f of files.slice(0, 20)) console.log(`${String(f.parts).padStart(6)}  ${f.file}`)
  }
}
