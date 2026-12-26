/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { resolve, relative } from 'path'

const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf-8')

/**
 * Regression tests for CSS bugs caught during manual testing.
 * These verify structural properties of the CSS to prevent
 * accidental moves/deletions during future edits.
 */

// Helper: extract lines between a selector and its closing brace
function getRuleLines(selector: string, source = css): string[] {
  // Match the selector at the start of a line to avoid matching it inside another selector
  const needle = '\n' + selector + ' {'
  const idx = source.indexOf(needle)
  if (idx === -1) return []
  const start = source.indexOf('{', idx) + 1
  let depth = 1
  let end = start
  while (depth > 0 && end < source.length) {
    if (source[end] === '{') depth++
    if (source[end] === '}') depth--
    end++
  }
  return source.slice(start, end - 1).split('\n').map((l: string) => l.trim()).filter(Boolean)
}

// Helper: extract the body of a @keyframes at-rule by animation name.
// Mirrors getRuleLines' brace walk; returns '' when the name is undefined.
function getKeyframes(name: string, source = css): string {
  const needle = '\n@keyframes ' + name + ' {'
  const idx = source.indexOf(needle)
  if (idx === -1) return ''
  const start = source.indexOf('{', idx) + 1
  let depth = 1
  let end = start
  while (depth > 0 && end < source.length) {
    if (source[end] === '{') depth++
    if (source[end] === '}') depth--
    end++
  }
  return source.slice(start, end - 1)
}

// Helper: extract the <style> block from a Vue SFC
function getVueStyleBlock(componentPath: string): string {
  const content = readFileSync(resolve(__dirname, '../../components', componentPath), 'utf-8')
  const match = content.match(/<style[^>]*>([\s\S]*?)<\/style>/)
  return match ? match[1] : ''
}

// Helper: every .vue file under src/, recursively. It exists because the flat
// readdirSync walks this file used to be built on only ever looked at
// src/components, silently skipping src/views, src/components/share and
// src/App.vue. Every rule here now walks through this helper (LIFT-1482) —
// a new `.vue` anywhere under src/ is in scope the day it lands, which a
// per-directory walk can never promise.
//
// Paths come back with forward slashes on every platform. `resolve` emits the
// native separator, so on Windows the non-vacuity guard's `includes('/views/')`
// and `includes('/share/')` checks matched nothing and the guard failed there
// while passing on Linux CI. Normalizing at the source keeps every consumer —
// the guard, and the `relative()` offender messages — separator-agnostic.
function collectVueFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue
    const full = resolve(dir, entry.name).replace(/\\/g, '/')
    if (entry.isDirectory()) out.push(...collectVueFiles(full))
    else if (entry.name.endsWith('.vue')) out.push(full)
  }
  return out.sort()
}

// Helper: drop /* … */ comments. Any rule that DERIVES its expectations from
// the stylesheet has to run this first, or the prose explaining a declaration
// reads as the declaration — e.g. the comment in index.css's --space-* block
// that names the token LIFT-1482 deleted would re-add 20px to the scale.
const stripCssComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')

// Helper: concatenate every <style> block in an SFC. matchAll, not match — a
// component may carry several (e.g. a scoped block alongside a global one).
function allVueStyleBlocks(content: string): string {
  let style = ''
  for (const m of content.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) style += m[1] + '\n'
  return style
}

describe('CSS regression tests', () => {
  describe('viewport-height unit convention (LIFT-1099)', () => {
    // Full-height/max-height surfaces must all use `svh` (smallest viewport
    // height). svh always fits regardless of browser-chrome state, so a nested
    // surface can never exceed the 100svh #app shell and get clipped, nor jump
    // when the URL bar collapses. `dvh`/`lvh`/bare `vh` are larger and are the
    // exact overflow risk this convention forbids. Any `<number>vh` token in a
    // property value must be prefixed with `s` (i.e. `svh`).
    it('uses only svh for every viewport-height value', () => {
      // Match a numeric length followed by an optional s/d/l prefix and `vh`
      // (svh, dvh, lvh, or bare vh — all forbidden except svh).
      const matches = css.match(/\d+(?:\.\d+)?(?:s|d|l)?vh\b/g) ?? []
      expect(matches.length, 'expected viewport-height units to exist').toBeGreaterThan(0)
      const offenders = matches.filter(m => !/svh\b/.test(m))
      expect(
        offenders,
        `non-svh viewport-height units found (use svh — see LIFT-1099): ${offenders.join(', ')}`
      ).toEqual([])
    })

    it('sizes the #app shell in svh', () => {
      const lines = getRuleLines('#app')
      expect(lines.some(l => l.startsWith('height: 100svh'))).toBe(true)
    })
  })

  describe('.tabContent base rule', () => {
    const lines = getRuleLines('.tabContent')

    // Regression: padding was accidentally moved to .modal-open override,
    // breaking scroll on the main exercise list (PR #37)
    it('has padding-top', () => {
      expect(lines.some(l => l.startsWith('padding-top'))).toBe(true)
    })

    it('has padding-bottom for tab bar clearance', () => {
      expect(lines.some(l => l.startsWith('padding-bottom'))).toBe(true)
    })

    it('has overflow-y: auto for scrolling', () => {
      expect(lines.some(l => l.includes('overflow-y') && l.includes('auto'))).toBe(true)
    })

    // Regression: keyboard/screen-reader focus must clear the fixed tab bar
    // (WCAG 2.2 SC 2.4.11 Focus Not Obscured). Without scroll-padding-bottom the
    // browser scrolls focused rows flush to the viewport edge, tucking them
    // under the floating glass bar (LIFT-681).
    it('has scroll-padding-bottom so focus clears the fixed tab bar', () => {
      const rule = lines.find(l => l.startsWith('scroll-padding-bottom'))
      expect(rule).toBeTruthy()
      // Must account for the safe-area inset on notched devices
      expect(rule).toContain('safe-area-inset-bottom')
    })
  })

  describe('html.modal-open .tabContent override', () => {
    const lines = getRuleLines('html.modal-open .tabContent')

    // Regression: must lock scroll on the container, not the overlay (PR #27)
    it('sets overflow: hidden to lock scroll', () => {
      expect(lines.some(l => l.includes('overflow') && l.includes('hidden'))).toBe(true)
    })

    it('sets touch-action: none for iOS', () => {
      expect(lines.some(l => l.includes('touch-action') && l.includes('none'))).toBe(true)
    })

    // Regression: padding should NOT be in this override (PR #37)
    it('does not contain padding-top (belongs in base rule)', () => {
      expect(lines.some(l => l.startsWith('padding-top'))).toBe(false)
    })

    it('does not contain padding-bottom (belongs in base rule)', () => {
      expect(lines.some(l => l.startsWith('padding-bottom'))).toBe(false)
    })
  })

  describe('.repMaxOverlay', () => {
    const lines = getRuleLines('.repMaxOverlay')

    // Regression: drag handle hidden behind Dynamic Island in PWA mode (PR #22)
    it('has safe-area-inset-top padding for Dynamic Island', () => {
      expect(lines.some(l => l.includes('safe-area-inset-top'))).toBe(true)
    })
  })

  describe('every .repMaxOverlay panel animates in (LIFT-1463)', () => {
    // The overlay itself fades in (overlayFadeIn, on .repMaxOverlay), so a panel
    // with no entrance of its own hard-cuts into place against a backdrop that
    // is still fading — the modal arrives before the scrim it sits on.
    //
    // Derived from the .vue sources, not enumerated. Ten of the eleven panels
    // carry .repMaxModal and inherit modalScaleIn for free, so a hardcoded list
    // would have listed exactly the ten that were already fine: the one that was
    // missed is ExerciseDetailModal — the app's most-opened modal — precisely
    // BECAUSE it is the single panel with its own box class (.wtDetailModal) and
    // therefore the single one not covered by that inheritance. The next panel
    // to opt out of .repMaxModal has the same shape and is caught here.
    const srcRoot = resolve(__dirname, '../..')
    const panels: { file: string; classes: string[]; scoped: string }[] = []
    for (const file of collectVueFiles(srcRoot)) {
      const content = readFileSync(file, 'utf-8')
      const scoped = allVueStyleBlocks(content)
      for (const m of content.matchAll(/class="repMaxOverlay\b[^"]*"/g)) {
        // The panel is the next element carrying a static class attribute.
        const rest = content.slice((m.index ?? 0) + m[0].length)
        const panel = rest.match(/>\s*<[a-zA-Z][^>]*?\bclass="([^"]+)"/)
        if (!panel) continue
        panels.push({
          file: relative(srcRoot, file).replace(/\\/g, '/'),
          classes: panel[1].split(/\s+/).filter(Boolean),
          scoped,
        })
      }
    }

    it('resolves a panel for every overlay in the sources', () => {
      // Non-vacuity: a derivation that stops matching would otherwise pass by
      // finding nothing to check.
      expect(panels.length).toBeGreaterThanOrEqual(10)
      expect(panels.every(p => p.classes.length > 0)).toBe(true)
      // The scan must reach src/views, not just src/components — that is where
      // the offender lives.
      expect(panels.some(p => p.classes.includes('wtDetailModal'))).toBe(true)
    })

    it('every panel class set declares an enter animation', () => {
      const offenders = panels
        .filter(p => !p.classes.some(c =>
          [...getRuleLines('.' + c), ...getRuleLines('.' + c, p.scoped)]
            .some(l => l.startsWith('animation'))
        ))
        .map(p => `${p.file}: .${p.classes.join('.')}`)
      expect(offenders).toEqual([])
    })

    it('ExerciseDetailModal enters without animating transform', () => {
      // Premise, stated rather than assumed: this panel is bound to
      // useSwipeToDismiss's dragStyle(), which writes an inline `transform`
      // while the user drags. A RUNNING CSS animation outranks inline author
      // styles, so an entrance keyframed on `transform` would swallow the first
      // 250ms of a drag and then snap to it. `translate`/`scale` apply before
      // `transform` in the same chain, so they compose with the gesture.
      const sfc = readFileSync(resolve(srcRoot, 'views/ExerciseDetailModal.vue'), 'utf-8')
      expect(sfc).toContain('dragStyle()')

      const decl = getRuleLines('.wtDetailModal').find(l => l.startsWith('animation'))
      expect(decl, '.wtDetailModal must declare an animation').toBeDefined()
      const name = decl?.match(/animation:\s*([\w-]+)/)?.[1] ?? ''
      const frames = getKeyframes(name)
      expect(frames, `@keyframes ${name} must exist`).not.toBe('')
      expect(frames).not.toMatch(/\btransform\s*:/)
      // …and is not a no-op keyframe that trivially satisfies the line above.
      expect(frames).toMatch(/\btranslate\s*:/)
      expect(frames).toMatch(/\bscale\s*:/)
      expect(frames).toMatch(/\bopacity\s*:/)
    })
  })

  describe('.settingsSheet', () => {
    const lines = getRuleLines('.settingsSheet')

    // Regression: drag handle hidden behind Dynamic Island in PWA mode (PR #28)
    it('accounts for safe-area-inset-top in max-height', () => {
      expect(lines.some(l => l.includes('safe-area-inset-top'))).toBe(true)
    })
  })

  describe('.previewBanner is data-mode aware, not OS-color-scheme aware (LIFT-1097)', () => {
    const lines = getRuleLines('.previewBanner')

    // The app resolves light/dark explicitly via the data-mode attribute
    // (useTheme applyResolvedMode), so a user who forces a mode opposite their
    // OS still gets consistent styling. The banner must follow the same tokens
    // instead of hardcoding hex and switching on prefers-color-scheme.
    it('uses theme tokens for color/background/border, not hardcoded hex', () => {
      expect(lines.some(l => l.startsWith('color:') && l.includes('var(--accent'))).toBe(true)
      expect(lines.some(l => l.startsWith('background:') && l.includes('var(--accent-subtle'))).toBe(true)
      expect(lines.some(l => l.startsWith('border-bottom:') && l.includes('var(--border'))).toBe(true)
    })

    it('does not hardcode hex colors', () => {
      expect(lines.some(l => /#[0-9a-fA-F]{3,6}/.test(l))).toBe(false)
    })

    // Regression guard: prefers-color-scheme couples visuals to the OS scheme,
    // breaking the data-mode invariant. index.css must contain zero such rules.
    it('index.css has no prefers-color-scheme override', () => {
      expect(css.includes('@media (prefers-color-scheme')).toBe(false)
    })
  })

  describe('.wtDetailTabs segmented control', () => {
    const lines = getRuleLines('.wtDetailTabs')

    it('has border-radius for pill shape', () => {
      expect(lines.some(l => l.includes('border-radius'))).toBe(true)
    })

    it('uses bg-secondary background', () => {
      expect(lines.some(l => l.includes('--bg-secondary'))).toBe(true)
    })
  })

  describe('.wtSetCard date-grouped card', () => {
    const lines = getRuleLines('.wtSetCard')

    it('has border-radius for rounded corners', () => {
      expect(lines.some(l => l.includes('border-radius'))).toBe(true)
    })

    it('has border for visibility in light themes', () => {
      expect(lines.some(l => l.includes('border') && l.includes('--border'))).toBe(true)
    })

    it('uses bg-elevated background', () => {
      expect(lines.some(l => l.includes('--bg-elevated'))).toBe(true)
    })
  })

  describe('.wtGraphWrap chart card', () => {
    const lines = getRuleLines('.wtGraphWrap')

    it('has border-radius for rounded corners', () => {
      expect(lines.some(l => l.includes('border-radius'))).toBe(true)
    })

    it('has border for visibility in light themes', () => {
      expect(lines.some(l => l.includes('border') && l.includes('--border'))).toBe(true)
    })
  })

  describe('.settingsScrollBody', () => {
    const lines = getRuleLines('.settingsScrollBody')

    it('exists as separate scroll container from settingsSheet', () => {
      expect(lines.length).toBeGreaterThan(0)
    })

    it('has overflow-y: auto', () => {
      expect(lines.some(l => l.includes('overflow-y') && l.includes('auto'))).toBe(true)
    })
  })

  describe('.settingsSegment weight goal control', () => {
    const lines = getRuleLines('.settingsSegment')

    it('has border-radius for pill shape', () => {
      expect(lines.some(l => l.includes('border-radius'))).toBe(true)
    })
  })

  describe('.settingsInput', () => {
    const lines = getRuleLines('.settingsInput')

    it('has min-height for touch targets', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('.wtSetBtn equal-width action buttons', () => {
    const lines = getRuleLines('.wtSetBtn')

    it('uses flex: 1 for equal widths', () => {
      expect(lines.some(l => l.includes('flex') && l.includes('1'))).toBe(true)
    })

    it('has min-height for touch targets', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  // LIFT-1349: the set / bodyweight-entry / timeline rows became disclosures
  // whose trigger is a real <button>. The row's padding had to move ONTO that
  // button — a button sized to its text alone inside a padded row is a ~20px
  // tap target where the row used to be 44px, i.e. fixing the keyboard path by
  // breaking the touch one.
  describe('row disclosure triggers fill their row (LIFT-1349)', () => {
    const triggers = [
      { trigger: '.wtSetRowMain', row: '.wtSetRow', hint: 'set / bodyweight entry row' },
      { trigger: '.wtTimelineRowMain', row: '.wtTimelineRow', hint: 'timeline set row' },
    ]

    for (const { trigger, row, hint } of triggers) {
      it(`${trigger} (${hint}) has min-height: 44px`, () => {
        const lines = getRuleLines(trigger)
        expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
      })

      it(`${trigger} (${hint}) carries the row's padding and spans its width`, () => {
        const lines = getRuleLines(trigger)
        expect(lines.some(l => l.startsWith('padding') && l.includes('12px') && l.includes('16px'))).toBe(true)
        expect(lines.some(l => l.startsWith('width: 100%'))).toBe(true)
      })

      it(`${row} (${hint}) no longer pads around the trigger`, () => {
        // A row that keeps its own padding insets the button away from its own
        // edges, which is the ~20px-target regression above.
        const lines = getRuleLines(row)
        const padding = lines.filter(l => l.startsWith('padding'))
        expect(padding.every(l => !/\d+px\s+\d+px/.test(l))).toBe(true)
      })
    }

    it('.wtSetActions carries the row inset itself', () => {
      // Its row has no padding left to give it (see above), so an action bar
      // without its own inset sits flush against the card edge.
      const lines = getRuleLines('.wtSetActions')
      expect(lines.some(l => l.startsWith('padding') && l.includes('16px'))).toBe(true)
    })
  })

  describe('.wtPrevSessionChip quick-fill / ladder chips (#741)', () => {
    const lines = getRuleLines('.wtPrevSessionChip')

    it('has min-height: 44px for iOS HIG touch target', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    it('keeps ladder state classes on theme tokens (no hardcoded colors)', () => {
      const next = getRuleLines('.wtPrevSessionChipNext')
      expect(next.some(l => l.includes('var(--accent-subtle)'))).toBe(true)
      expect(next.some(l => l.includes('var(--accent)'))).toBe(true)
      expect(next.some(l => /#[0-9a-fA-F]{3,8}/.test(l))).toBe(false)
    })
  })

  describe('destructive controls track the per-theme --danger token (LIFT-1098)', () => {
    // Regression: several destructive controls hardcoded red literals
    // (#ff6b6b, #ff4444) or a literal #fff on-danger text instead of the
    // per-theme --danger / --text-on-accent tokens. Because --danger varies
    // per theme (e.g. #ff5a5a vs #dc2626 vs #f87171), the fixed values drifted
    // from the palette and could fall out of AA contrast in some themes.

    it('.devBtnDanger uses --danger / --danger-subtle, no hardcoded hex', () => {
      const lines = getRuleLines('.devBtnDanger')
      expect(lines.length, '.devBtnDanger rule not found').toBeGreaterThan(0)
      expect(lines.some(l => l.includes('color: var(--danger)'))).toBe(true)
      expect(lines.some(l => l.includes('border-color: var(--danger-subtle)'))).toBe(true)
      expect(lines.some(l => /#[0-9a-fA-F]{3,8}/.test(l))).toBe(false)
    })

    it('.wtEditDeleteConfirmDanger uses --danger bg with --text-on-accent text', () => {
      const lines = getRuleLines('.wtEditDeleteConfirmDanger')
      expect(lines.length, '.wtEditDeleteConfirmDanger rule not found').toBeGreaterThan(0)
      expect(lines.some(l => l.includes('background: var(--danger)'))).toBe(true)
      expect(lines.some(l => l.includes('color: var(--text-on-accent)'))).toBe(true)
      expect(lines.some(l => /#[0-9a-fA-F]{3,8}/.test(l))).toBe(false)
    })

    it('.resetConfirmDanger uses --danger and drops the !important literal', () => {
      // Scoped to .unlockDismiss so the token wins on specificity, not !important.
      const lines = getRuleLines('.unlockDismiss.resetConfirmDanger')
      expect(lines.length, '.unlockDismiss.resetConfirmDanger rule not found').toBeGreaterThan(0)
      expect(lines.some(l => l.includes('background: var(--danger)'))).toBe(true)
      expect(lines.some(l => l.includes('!important'))).toBe(false)
      expect(lines.some(l => /#[0-9a-fA-F]{3,8}/.test(l))).toBe(false)
      // The unscoped literal must be gone so the accent base cannot win.
      expect(css).not.toContain('#ff4444 !important')
    })
  })

  describe('.bwExportBtn bodyweight Health-export button (#1159)', () => {
    const lines = getRuleLines('.bwExportBtn')

    it('meets the 44px iOS HIG touch target in both dimensions', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
      expect(lines.some(l => l.includes('min-width') && l.includes('44px'))).toBe(true)
    })

    it('self-centers against the baseline-aligned hero row', () => {
      expect(lines.some(l => l.includes('align-self') && l.includes('center'))).toBe(true)
    })
  })

  describe('.topBarCoachBtn AI Review entry (#972)', () => {
    // The AI Review entry moved from a full-width Workouts card to a compact
    // top-bar icon on the Calendar tab; it must inherit the shared 44px
    // top-bar button sizing (.settingsGearBtn, .topBarPlusBtn, .topBarCoachBtn).
    const lines = getRuleLines('.topBarCoachBtn')

    it('meets the 44px iOS HIG touch target via the shared top-bar rule', () => {
      expect(lines.some(l => l.startsWith('width') && l.includes('44px'))).toBe(true)
      expect(lines.some(l => l.startsWith('height') && l.includes('44px'))).toBe(true)
    })

    it('the removed Workouts entry card does not linger in the stylesheet', () => {
      expect(css.includes('.wtCoachCard')).toBe(false)
    })
  })

  describe('.syncIndicator sync-status button (LIFT-1323)', () => {
    // It was a 24px icon-only span explaining itself through a :title tooltip.
    // Now that it opens the sync sheet it is a real button, and it owes the
    // same 44pt target as its top-bar siblings.
    const lines = getRuleLines('.syncIndicator')

    it('meets the 44px iOS HIG touch target in both dimensions', () => {
      expect(lines.some(l => l.startsWith('width') && l.includes('44px'))).toBe(true)
      expect(lines.some(l => l.startsWith('height') && l.includes('44px'))).toBe(true)
    })

    it('resets the native button chrome it now inherits', () => {
      expect(lines.some(l => l.startsWith('border') && l.includes('none'))).toBe(true)
      expect(lines.some(l => l.startsWith('background') && l.includes('none'))).toBe(true)
    })

    // The spin belongs on the icon: animating the 44pt box would drag its
    // pressed-state background around with it.
    it('spins the icon rather than the hit area', () => {
      expect(getRuleLines('.syncIndicator--syncing').some(l => l.startsWith('animation'))).toBe(false)
      expect(getRuleLines('.syncIndicator--syncing svg').some(l => l.includes('syncSpin'))).toBe(true)
    })
  })

  describe('sync-status sheet actions (LIFT-1323)', () => {
    it.each(['.syncSheetRetry', '.syncSheetClose'])('%s has min-height: 44px', (selector) => {
      expect(getRuleLines(selector).some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    // The retry outcome renders directly above the button that produced it, so
    // appearing from nothing would shove that button down under the finger
    // that just pressed it.
    it('reserves space for the retry outcome so it cannot shift the layout', () => {
      expect(getRuleLines('.syncSheetResult').some(l => l.startsWith('min-height'))).toBe(true)
    })
  })

  describe('Vue component touch target compliance', () => {
    // jsdom does not apply scoped CSS from Vue SFCs, so getComputedStyle
    // cannot verify sizing in component tests. These CSS regression tests
    // read the stylesheet source directly to assert 44px touch targets.

    describe('.mgHeader in MuscleGroupChart', () => {
      const style = getVueStyleBlock('MuscleGroupChart.vue')
      const lines = getRuleLines('.mgHeader', style)

      it('has min-height: 44px for iOS HIG touch target', () => {
        expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
      })
    })

    describe('.mgRow in MuscleGroupChart', () => {
      const style = getVueStyleBlock('MuscleGroupChart.vue')
      const lines = getRuleLines('.mgRow', style)

      it('has min-height: 44px for iOS HIG touch target', () => {
        expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
      })
    })
  })

  // #617: the RPE chips are a tiling radiogroup, so they must be SIZED to the
  // 44pt floor — an absolutely-positioned ::before overlay would butt against
  // the neighbouring chip and a near-miss would pick the wrong RPE (#990).
  describe('RPE controls touch targets (#617)', () => {
    it('.wtRPEChip is sized to 44px in both dimensions, not overlay-extended', () => {
      const lines = getRuleLines('.wtRPEChip')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
      expect(lines.some(l => l.includes('min-width') && l.includes('44px'))).toBe(true)
    })

    it('.wtRPEToggle has min-height: 44px for iOS HIG compliance', () => {
      const lines = getRuleLines('.wtRPEToggle')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    // The chips flex to share the row now that the scale is five points plus a
    // half modifier. `flex: 1 1 0` alone would happily shrink them under the
    // floor on a narrow sheet, so the min-width above has to stay paired with a
    // wrapping container — the ½ chip drops to a second line instead.
    it('.wtRPEScale wraps rather than shrinking chips below the 44pt floor', () => {
      const lines = getRuleLines('.wtRPEScale')
      expect(lines.some(l => l.includes('flex-wrap') && l.includes('wrap'))).toBe(true)
      const points = getRuleLines('.wtRPEPoints')
      expect(points.some(l => l.includes('flex-wrap') && l.includes('wrap'))).toBe(true)
    })

    it('.wtRPEChip flexes to share the row', () => {
      const lines = getRuleLines('.wtRPEChip')
      expect(lines.some(l => l.includes('flex:') && l.includes('1 1 0'))).toBe(true)
    })

    // The ½ chip reads quieter than the five value chips, but only while it is
    // OFF. `.wtRPEHalfChip` and `.wtRPEChipActive` are both single-class, so an
    // unscoped muted colour sitting later in the file wins on source order and
    // paints --text-muted onto the accent fill — measured at 3.31:1, under the
    // 4.5:1 AA floor, on a chip that looks selected.
    it('.wtRPEHalfChip only dims itself while inactive', () => {
      expect(getRuleLines('.wtRPEHalfChip')).toEqual([])
      const scoped = getRuleLines('.wtRPEHalfChip:not(.wtRPEChipActive)')
      expect(scoped.some(l => l.includes('color') && l.includes('--text-muted'))).toBe(true)
    })
  })

  // The effort toggle and the RPE pill share ONE row (#1271 / LIFT-617).
  // Stacking them cost 112px of sheet height unconditionally — both rows were
  // already at the 44pt floor, so the sheet paid the same whether or not
  // either annotation was used.
  describe('set-annotation row shares one line', () => {
    it('.wtEffortRow is a flex row so both annotations sit side by side', () => {
      const lines = getRuleLines('.wtEffortRow')
      expect(lines.some(l => l.includes('display') && l.includes('flex'))).toBe(true)
      expect(lines.some(l => l.includes('gap') && l.includes('8px'))).toBe(true)
    })

    // Only the effort label grows ("Went for rep 12"), so it must take the
    // truncation rather than push the RPE pill off the row.
    it('.wtEffortToggleLabel truncates instead of overflowing the row', () => {
      const lines = getRuleLines('.wtEffortToggleLabel')
      expect(lines.some(l => l.includes('text-overflow') && l.includes('ellipsis'))).toBe(true)
      expect(lines.some(l => l.includes('min-width') && l.includes('0'))).toBe(true)
      expect(getRuleLines('.wtEffortToggle').some(l => l.includes('min-width') && l.includes('0'))).toBe(true)
    })

    // The pill is fixed-width so a long rep label never squeezes the value out.
    it('.wtRPEToggle does not shrink', () => {
      expect(getRuleLines('.wtRPEToggle').some(l => l.includes('flex') && l.includes('none'))).toBe(true)
    })
  })

  describe('.wtTimerEditResetBtn touch target', () => {
    const lines = getRuleLines('.wtTimerEditResetBtn')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    it('has adequate padding (not 4px)', () => {
      const paddingLine = lines.find(l => l.startsWith('padding'))
      expect(paddingLine).toBeDefined()
      // Ensure padding is at least 8px vertically
      expect(paddingLine).not.toMatch(/padding:\s*4px/)
    })
  })

  describe('.wtTimerPresetSm touch target', () => {
    const lines = getRuleLines('.wtTimerPresetSm')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('.wtTimerEditCountdown touch target', () => {
    const lines = getRuleLines('.wtTimerEditCountdown')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('.wtSuggestionSegment touch target (#759)', () => {
    // The Suggestions-drawer segmented control is a new interactive element;
    // each segment must meet the project's 44pt iOS touch-target minimum.
    const lines = getRuleLines('.wtSuggestionSegment')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('.wtExManagerLabel touch target (#1252)', () => {
    // The exercise manager's row label is a tappable expander sitting beside
    // the expand chevron. Its two text lines plus padding measure 43px on
    // their own — one pixel under the floor — so the min-height is load-
    // bearing, not decorative. Sizing (not a ::before overlay) is mandatory
    // here: these labels tile vertically, so an oversized overlay would reach
    // into the next row and expand the wrong exercise.
    const lines = getRuleLines('.wtExManagerLabel')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    it('centers its stacked lines so the extra height is not top-aligned dead space', () => {
      expect(lines.some(l => l.includes('justify-content') && l.includes('center'))).toBe(true)
    })
  })

  describe('guided session plan touch targets (#1256)', () => {
    // The plan card adds two interactive elements — the collapse toggle and
    // the per-exercise rows; both must meet the 44pt iOS touch-target minimum.
    it('.wtSessionPlanToggle has min-height: 44px', () => {
      const lines = getRuleLines('.wtSessionPlanToggle')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    it('.wtSessionPlanRow has min-height: 44px', () => {
      const lines = getRuleLines('.wtSessionPlanRow')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('year-in-review entry point (#1018)', () => {
    // The year view's only call to action. It reuses .calLogBtn's accent-outline
    // treatment, so it owes the same 44pt floor and the same theme tokens — a
    // hardcoded accent here would be invisible on the themes that invert.
    const lines = getRuleLines('.calRecapBtn')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    it('draws its accent from theme custom properties, never a literal', () => {
      expect(lines.some(l => l.startsWith('color:') && l.includes('var(--accent)'))).toBe(true)
      expect(lines.some(l => l.startsWith('border:') && l.includes('var(--accent)'))).toBe(true)
      expect(lines.some(l => /#[0-9a-f]{3,8}\b/i.test(l))).toBe(false)
    })
  })

  describe('.wtIntensitySlider touch target (#770)', () => {
    // The Intensity-lens slider is a draggable control; its hit area must meet
    // the project's 44pt iOS touch-target minimum.
    const lines = getRuleLines('.wtIntensitySlider')

    it('has min-height: 44px for iOS HIG compliance', () => {
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('intensity preset editor touch targets (#776)', () => {
    // The Settings preset editor adds two new interactive controls; both must
    // meet the project's 44pt iOS touch-target minimum.
    it('.settingsPresetDelete is a 44x44 hit area', () => {
      const lines = getRuleLines('.settingsPresetDelete')
      expect(lines.some(l => l.includes('width') && l.includes('44px'))).toBe(true)
      expect(lines.some(l => l.includes('height') && l.includes('44px'))).toBe(true)
    })

    it('.settingsPresetAdd has min-height: 44px', () => {
      const lines = getRuleLines('.settingsPresetAdd')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('.wtTagPickerChip touch target (#990)', () => {
    // Regression: the picker chips carried only `padding: 8px 16px` around
    // 13px text, so they measured 33px tall (38px in rows containing the
    // larger --font-body "+" add chip, which stretches its row) — well under
    // the project's 44pt iOS floor. The class is shared by five pickers:
    // WorkoutTracker's new-exercise Tags and Gym rows, and EditExerciseModal's
    // Tags, Equipment and Gym rows, so the height must live on the shared rule
    // rather than being patched per surface.
    //
    // Sized rather than padded out with a transparent ::before hit-area (the
    // .logSetFieldClear approach): that trick suits an isolated control ringed
    // by inert whitespace, but these chips tile in a wrapping 8px-gap row, so
    // 44px overlays over 33px pills would tile edge-to-edge and a near-miss in
    // the gutter would toggle the neighbouring chip instead of doing nothing.
    it('.wtTagPickerChip has min-height: 44px for iOS HIG compliance', () => {
      const lines = getRuleLines('.wtTagPickerChip')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })

    // The chip must carry the height itself: .wtTagPicker is a plain flex row,
    // so a chip alone in its row has nothing to stretch against.
    it('does not depend on a fixed height that would clip wrapped labels', () => {
      const lines = getRuleLines('.wtTagPickerChip')
      expect(lines.some(l => /^height:/.test(l))).toBe(false)
    })

    // The "+" chip is the narrowest in every picker; its 44pt width comes from
    // min-width, not from a text label.
    it('.wtTagAddChip keeps min-width: 44px so the "+" is a full target', () => {
      const lines = getRuleLines('.wtTagAddChip')
      expect(lines.some(l => l.includes('min-width') && l.includes('44px'))).toBe(true)
    })

    // The inline add input replaces the "+" chip in the same row. With no tags
    // or gyms configured it is the only item in that row, so flex stretch alone
    // would leave it at its natural 33px.
    it('.wtTagInlineInput matches the 44pt floor it swaps in for', () => {
      const lines = getRuleLines('.wtTagInlineInput')
      expect(lines.some(l => l.includes('min-height') && l.includes('44px'))).toBe(true)
    })
  })

  describe('brace balance', () => {
    // Regression: an extra closing brace in index.css caused a CSS minifier
    // warning ("unexpected }") that could silently drop rules in production.
    it('index.css has balanced braces', () => {
      let depth = 0
      const lines = css.split('\n')
      for (let i = 0; i < lines.length; i++) {
        for (const ch of lines[i]) {
          if (ch === '{') depth++
          if (ch === '}') depth--
        }
        if (depth < 0) {
          expect.fail(`Extra closing brace at line ${i + 1}: "${lines[i].trim()}"`)
        }
      }
      if (depth !== 0) {
        expect.fail(`Brace imbalance: ${depth > 0 ? depth + ' unclosed' : Math.abs(depth) + ' extra closing'} brace(s)`)
      }
    })

    // The third flat readdirSync in this file, and the last (LIFT-1482). It had
    // the same blind spot the spacing rule below did — src/views and
    // src/components/share were never in scope — and an unbalanced brace there
    // is worse than off-scale spacing: it silently swallows or leaks rules past
    // the end of the block the author was editing.
    it('Vue component style blocks have balanced braces — in views and share too', () => {
      const src = resolve(__dirname, '../..')
      const scanned: string[] = []
      for (const file of collectVueFiles(src)) {
        const content = readFileSync(file, 'utf-8')
        const rel = relative(resolve(src, '..'), file).replace(/\\/g, '/')
        for (const m of content.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
          scanned.push(rel)
          let depth = 0
          for (const ch of m[1]) {
            if (ch === '{') depth++
            if (ch === '}') depth--
          }
          if (depth !== 0) {
            expect.fail(`${rel}: brace imbalance (${depth > 0 ? depth + ' unclosed' : Math.abs(depth) + ' extra closing'})`)
          }
        }
      }
      // Non-vacuity: a walk that reached nothing would pass this silently.
      expect(scanned.length).toBeGreaterThan(25)
      expect(scanned.some((f) => f.startsWith('src/views/'))).toBe(true)
      expect(scanned.some((f) => f.startsWith('src/components/share/'))).toBe(true)
    })
  })

  describe('.srOnly screen-reader utility', () => {
    it('has position: absolute and clip to hide visually', () => {
      const lines = getRuleLines('.srOnly')
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.some(l => l.startsWith('position: absolute'))).toBe(true)
      expect(lines.some(l => l.startsWith('clip: rect(0, 0, 0, 0)'))).toBe(true)
      expect(lines.some(l => l.startsWith('overflow: hidden'))).toBe(true)
    })

    it('.srOnlyFocusable becomes visible on focus with proper styling', () => {
      const lines = getRuleLines('.srOnly.srOnlyFocusable:focus')
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.some(l => l.startsWith('position: fixed'))).toBe(true)
      expect(lines.some(l => l.startsWith('clip: auto'))).toBe(true)
      expect(lines.some(l => l.startsWith('overflow: visible'))).toBe(true)
      expect(lines.some(l => l.startsWith('z-index: 10000'))).toBe(true)
      expect(lines.some(l => l.startsWith('width: auto'))).toBe(true)
      expect(lines.some(l => l.startsWith('height: auto'))).toBe(true)
    })
  })

  describe('WCAG 2.4.1 skip-to-content (LIFT-551)', () => {
    const appVue = readFileSync(resolve(__dirname, '../../App.vue'), 'utf-8')

    it('App.vue has a skip-to-content link targeting #main-content', () => {
      expect(appVue).toContain('href="#main-content"')
      expect(appVue).toContain('Skip to content')
    })

    it('App.vue has a main-content target element with tabindex=-1', () => {
      expect(appVue).toContain('id="main-content"')
      expect(appVue).toMatch(/id="main-content"[^>]*tabindex="-1"/)
    })

    it('skip link uses srOnly srOnlyFocusable classes', () => {
      expect(appVue).toMatch(/class="srOnly srOnlyFocusable"[^>]*>Skip to content</)
    })
  })

  /**
   * Spacing scale compliance (LIFT-1482).
   *
   * Two things were wrong here until LIFT-1482, and they compounded.
   *
   * (1) The component half walked its files with a FLAT readdirSync of
   *     src/components, so src/views, src/components/share/** and src/App.vue
   *     had never been in scope — the same blind spot LIFT-1460 closed one
   *     `describe` over, in the sibling rule, over the same file tree. It was
   *     not vacuous: the two AI-Coach sheets (the newest views, i.e. exactly
   *     where an unwatched rule drifts first) carried four off-scale values,
   *     and SharePickerSheet's sheet chrome carried four more.
   *
   * (2) The SCALE was a restated literal, and it disagreed with the stylesheet
   *     it was policing: index.css declared `--space-5: 20px` while the set
   *     omitted 20 and CLAUDE.md's UI checklist names 4/8/12/16/24/32. The set
   *     is now DERIVED from the `--space-*` declarations, so the tokens and the
   *     rule are one decision — the enumeration-drift lesson LIFT-1460's font
   *     tokens carry, applied to the other axis of the same design system.
   *     `--space-5` was deleted rather than admitted into the scale: it had
   *     zero references anywhere in the app, and index.css's ~9k lines contain
   *     no 20px spacing value at all, so the codebase had already voted. The
   *     four bare `20px` gutters it would have blessed lived in the one file
   *     the flat walk could not see, 4px out of line with the thumbnail rail
   *     directly above them.
   *
   * ONE exemption, the same boundary LIFT-1460 drew: src/components/share/cards/**
   * renders into a fixed 360x360 / 360x640 surface that html-to-image
   * rasterises, so its geometry is a canvas layout rather than app chrome.
   * SharePickerSheet's own sheet chrome sits outside that surface and IS in
   * scope — the line is the card directory, not the share directory.
   */
  describe('spacing scale compliance (4/8/12/16/24/32)', () => {
    const SRC = resolve(__dirname, '../..')
    const REPO = resolve(SRC, '..')
    /** Fixed-size export surface: off-scale geometry there is correct. */
    const CARD_DIR = 'src/components/share/cards/'

    // Derived from the tokens, not restated beside them. Comments are stripped
    // first: the block's own prose names the token this issue deleted, and an
    // unstripped read would take that sentence for a declaration and hand 20px
    // straight back. Above the top token the 4pt grid continues in 8px steps
    // (40, 48, 56, …), which is a rule rather than a declaration, so it stays
    // explicit.
    const SCALE = new Set<number>()
    for (const m of stripCssComments(css).matchAll(/--space-\d+\s*:\s*(\d+)px\s*;/g)) {
      SCALE.add(parseInt(m[1], 10))
    }
    const isOnScale = (v: number) => SCALE.has(v) || (v >= 32 && v % 8 === 0)

    const spacingProps = /^\s*(padding|margin|gap|padding-top|padding-bottom|padding-left|padding-right|margin-top|margin-bottom|margin-left|margin-right|row-gap|column-gap)\s*:/
    const pxVal = /-?\d+(?=px)/g

    /** The off-scale px values on one declaration line; [] when there are none. */
    function offScaleValues(text: string): number[] {
      if (!spacingProps.test(text)) return []
      // calc() arithmetic is not a grid step, and env() insets are opaque.
      if (text.includes('calc(') || text.includes('env(')) return []
      const out: number[] = []
      let match
      pxVal.lastIndex = 0
      while ((match = pxVal.exec(text)) !== null) {
        const abs = Math.abs(parseInt(match[0], 10))
        // 1–2px are hairlines and optical nudges, not grid steps.
        if (abs > 2 && !isOnScale(abs)) out.push(abs)
      }
      return out
    }

    type Violation = { file: string; line: number; text: string; values: number[] }

    /** `firstLine` is the file line that `source`'s first line maps to. */
    function scan(source: string, file: string, firstLine: number): Violation[] {
      const out: Violation[] = []
      source.split('\n').forEach((text, i) => {
        const values = offScaleValues(text)
        if (values.length > 0) out.push({ file, line: firstLine + i, text: text.trim(), values })
      })
      return out
    }

    const report = (v: Violation[]) =>
      v.map(x => `  ${x.file}:${x.line}: ${x.text} (off-scale: ${x.values.join(', ')}px)`).join('\n')

    // Every .vue <style> block under src/, with real line numbers. matchAll,
    // not match: a component may carry several blocks (a scoped one alongside
    // a global one), and the second would otherwise be invisible.
    const vueFiles = collectVueFiles(SRC)
    const scannedFiles: string[] = []
    const componentViolations: Violation[] = []
    const cardViolations: Violation[] = []
    for (const file of vueFiles) {
      const content = readFileSync(file, 'utf-8')
      const rel = relative(REPO, file).replace(/\\/g, '/')
      let hasStyle = false
      for (const m of content.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        hasStyle = true
        const styleTagLine = content.slice(0, m.index).split('\n').length
        const found = scan(m[1], rel, styleTagLine)
        ;(rel.startsWith(CARD_DIR) ? cardViolations : componentViolations).push(...found)
      }
      if (hasStyle) scannedFiles.push(rel)
    }

    it('derives the scale from index.css\'s --space-* tokens', () => {
      // Pinning the DERIVED set is what forces the token block and CLAUDE.md's
      // UI checklist to stay one decision: re-declaring a `--space-5: 20px`
      // fails here rather than silently widening what the guard will accept.
      expect([...SCALE].sort((a, b) => a - b)).toEqual([4, 8, 12, 16, 24, 32])
      // And the rule above the top token still holds.
      expect(isOnScale(40)).toBe(true)
      expect(isOnScale(20)).toBe(false)

      // The comment stripping is load-bearing, not housekeeping: index.css's
      // own note in that block quotes the deleted declaration verbatim, and a
      // derivation that reads a sentence as a declaration is invisible to any
      // assertion over its output alone (LIFT-1412's class). Modelled on a
      // fixture rather than on the real file, so the proof survives a reword
      // of the prose it is about.
      const withComment = ':root { --space-4: 16px; /* not a --space-5: 20px; */ }'
      const read = (s: string) => [...s.matchAll(/--space-\d+\s*:\s*(\d+)px\s*;/g)].map(m => m[1])
      expect(read(withComment)).toEqual(['16', '20'])
      expect(read(stripCssComments(withComment))).toEqual(['16'])
    })

    it('scans index.css and every .vue <style> block — components, views AND cards', () => {
      // Non-vacuity. A walk that reached almost nothing is exactly what was
      // passing here for a long time (LIFT-1412's class), so the sweep has to
      // assert it arrived somewhere before the checks below mean anything.
      expect(scannedFiles.length).toBeGreaterThan(25)
      expect(scannedFiles.some(f => f.startsWith('src/views/'))).toBe(true)
      expect(scannedFiles).toContain('src/components/share/SharePickerSheet.vue')
      expect(scannedFiles.some(f => f.startsWith(CARD_DIR))).toBe(true)
      // App.vue carries no <style> block today — its CSS lives in index.css —
      // so it contributes nothing to scannedFiles. Pin the FILE list instead,
      // which is what puts a block added there tomorrow in scope.
      expect(vueFiles.some(f => f.endsWith('/App.vue'))).toBe(true)

      // The detector fires on the shapes that shipped, and not on the ones it
      // must ignore. The old rule matched a real 20px gutter as compliant.
      expect(offScaleValues('  padding: 10px 14px;')).toEqual([10, 14])
      expect(offScaleValues('  gap: 6px;')).toEqual([6])
      expect(offScaleValues('  padding: 0 20px 4px;')).toEqual([20])
      expect(offScaleValues('  gap: 12px;')).toEqual([])
      expect(offScaleValues('  width: 220px;')).toEqual([])
      expect(offScaleValues('  padding: calc(8px + env(safe-area-inset-bottom));')).toEqual([])
    })

    it('has no off-scale spacing values in index.css', () => {
      const violations = scan(css, 'src/index.css', 1)
      if (violations.length > 0) {
        expect.fail(`Found ${violations.length} spacing scale violation(s):\n${report(violations)}`)
      }
    })

    it('has no off-scale spacing values in Vue component style blocks', () => {
      if (componentViolations.length > 0) {
        expect.fail(
          `Found ${componentViolations.length} spacing scale violation(s) in Vue components:\n`
          + report(componentViolations),
        )
      }
    })

    it('the share-card exemption is still load-bearing', () => {
      // A directory-scoped exemption must not outlive its reason. LIFT-1460's
      // `the share cards are still the fixed-size surface the exemption is for`
      // pins the premise itself (.spThumbInner is a fixed 360px surface fed by
      // cardComponent()); this asserts the exemption is still doing work, so a
      // future cleanup that brings the cards onto the grid deletes it here
      // instead of leaving a dead pass behind.
      expect(cardViolations.length).toBeGreaterThan(10)
    })
  })

  describe('.wtDateBtnWrap date subtitle tap target', () => {
    // Regression: the date "Today" subtitle in the log modal became an
    // inline <span> wrapper during the modal redesign (d4974c2). With
    // display:inline, the absolutely-positioned overlay <input type="date">
    // only covered the 44x17px inline text box — below iOS's 44pt minimum
    // and unreliable for native picker activation. Fix (c16fc0b) requires
    // inline-block + padding to produce a proper touch target.
    const lines = getRuleLines('.wtDateBtnWrap')

    it('is display: inline-block (not inline or flex)', () => {
      expect(lines.some(l => l.startsWith('display: inline-block'))).toBe(true)
    })

    it('has padding to expand the touch target above 44pt', () => {
      // Text height is ~17pt; needs at least 16px padding top+bottom to reach 44pt
      const paddingLine = lines.find(l => l.startsWith('padding'))
      expect(paddingLine, 'padding rule missing on .wtDateBtnWrap').toBeTruthy()
      const match = paddingLine!.match(/padding:\s*(\d+)px/)
      expect(match, `padding value parse failed: ${paddingLine}`).toBeTruthy()
      expect(Number(match![1])).toBeGreaterThanOrEqual(14)
    })

    it('has negative margin to preserve visible layout', () => {
      expect(lines.some(l => l.startsWith('margin') && l.includes('-'))).toBe(true)
    })

    it('position: relative for the absolute overlay input', () => {
      expect(lines.some(l => l.startsWith('position: relative'))).toBe(true)
    })
  })

  describe('.wtDateOverlayInput picker-trigger integrity', () => {
    const lines = getRuleLines('.wtDateOverlayInput')

    it('is position: absolute with inset: 0 to cover the wrap', () => {
      expect(lines.some(l => l.startsWith('position: absolute'))).toBe(true)
      expect(lines.some(l => l.startsWith('inset: 0'))).toBe(true)
    })

    it('has z-index to sit above the label span', () => {
      // Without z-index, real touches on iOS may land on the static-positioned
      // label sibling instead of the input — which never opens the picker.
      expect(lines.some(l => l.startsWith('z-index'))).toBe(true)
    })

    it('does NOT have pointer-events: none', () => {
      // A prior fix attempt (reverted in b437ffe) added pointer-events:none
      // which caused iOS Safari to refuse showPicker() entirely.
      expect(lines.every(l => !l.startsWith('pointer-events: none'))).toBe(true)
    })
  })

  describe('content-visibility: auto for off-screen rendering skip (LIFT-633)', () => {
    const targets = [
      { selector: '.wtSetCard', hint: 'timeline date group' },
      { selector: '.wtTimelineRow', hint: 'timeline set row' },
      { selector: '.calWeekRow', hint: 'calendar week row' },
      { selector: '.calExGroup', hint: 'calendar exercise group' },
    ]

    for (const { selector, hint } of targets) {
      it(`${selector} (${hint}) has content-visibility: auto`, () => {
        const lines = getRuleLines(selector)
        expect(lines.some(l => l.includes('content-visibility') && l.includes('auto'))).toBe(true)
      })

      it(`${selector} (${hint}) has contain-intrinsic-size`, () => {
        const lines = getRuleLines(selector)
        expect(lines.some(l => l.includes('contain-intrinsic-size'))).toBe(true)
      })
    }
  })

  describe('WCAG 2.4.11 focus indicators on inputs with outline:none', () => {
    // Regression: 11 input elements had outline:none with only border-color
    // changes as focus replacement. WCAG 2.4.7 (Focus Visible) and 2.4.11
    // (Focus Appearance) require a clearly visible focus indicator — border-color
    // alone is insufficient for users with low vision. Fix: box-shadow ring on
    // :focus-visible for all affected inputs.

    const focusInputs = [
      { selector: '.settingsInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.settingsRange:focus-visible', shadow: '--accent-subtle' },
      { selector: '.wtSearchInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.wtTagInlineInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.logSetSheet .logSetFieldInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.wtRepsStepperInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.repMaxInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.iosStepperInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.wtTimerEditInput:focus-visible', shadow: '--accent-subtle' },
      { selector: '.deleteConfirmInput:focus-visible', shadow: '--danger-subtle' },
    ]

    for (const { selector, shadow } of focusInputs) {
      it(`${selector} has box-shadow focus ring`, () => {
        const lines = getRuleLines(selector)
        expect(lines.length, `${selector} rule not found`).toBeGreaterThan(0)
        expect(lines.some(l => l.includes('box-shadow') && l.includes(shadow))).toBe(true)
      })
    }
  })

  describe('forced-colors / High Contrast Mode glass borders (LIFT-682)', () => {
    // Regression: in forced-colors mode the UA drops backdrop-filter and
    // translucent backgrounds, so glass surfaces that rely on blur for
    // separation blend into adjacent content (WCAG 2.2 SC 1.4.11). A
    // @media (forced-colors: active) block must pin explicit system-color
    // borders on every glass surface so boundaries stay visible.

    function getAtRuleBody(query: string): string {
      const needle = '@media (' + query + ') {'
      const idx = css.indexOf(needle)
      if (idx === -1) return ''
      const start = css.indexOf('{', idx) + 1
      let depth = 1
      let end = start
      while (depth > 0 && end < css.length) {
        if (css[end] === '{') depth++
        if (css[end] === '}') depth--
        end++
      }
      return css.slice(start, end - 1)
    }

    const forcedBody = getAtRuleBody('forced-colors: active')

    it('has a @media (forced-colors: active) block', () => {
      expect(forcedBody.length).toBeGreaterThan(0)
    })

    const glassSurfaces = [
      '.tabBar',
      '.repMaxModal',
      '.kbSheet',
      '.legalSheet',
      '.confirmSheet',
      '.settingsSheet',
      '.wtCard',
      '.calCard',
      '.wtSetCard',
      '.wtGraphWrap',
    ]

    for (const selector of glassSurfaces) {
      it(`forced-colors block targets ${selector}`, () => {
        expect(forcedBody).toContain(selector)
      })
    }

    it('uses a system color keyword (CanvasText) for the border', () => {
      expect(forcedBody).toMatch(/border:\s*1px solid CanvasText/)
    })

    it('outlines the active-tab indicator with the Highlight system color', () => {
      expect(forcedBody).toContain('.tabIndicator')
      expect(forcedBody).toMatch(/border:\s*1px solid Highlight/)
    })

    it('has a @media (prefers-contrast: more) block strengthening glass edges', () => {
      const contrastBody = getAtRuleBody('prefers-contrast: more')
      expect(contrastBody.length).toBeGreaterThan(0)
      expect(contrastBody).toContain('.tabBar')
      expect(contrastBody).toContain('--border-strong')
    })
  })

  describe('.logSetFieldClear 44pt touch target (LIFT-685)', () => {
    // Regression: the inline "clear weight" × chip was a bare 24x24px button
    // with padding:0 — exactly the WCAG 2.2 SC 2.5.8 floor but well below the
    // project's own 44pt iOS standard, making it easy to mis-tap during fast
    // set entry. Fix: keep the compact 24px visible chip but extend the tap
    // target to 44x44pt via an absolutely-positioned ::before overlay so the
    // layout (and the 44px weight value next to it) never shifts.
    const lines = getRuleLines('.logSetSheet .logSetFieldClear')
    const beforeLines = getRuleLines('.logSetSheet .logSetFieldClear::before')

    it('keeps the visible chip at a compact 24px (no layout growth)', () => {
      expect(lines.some(l => l.startsWith('width: 24px'))).toBe(true)
      expect(lines.some(l => l.startsWith('height: 24px'))).toBe(true)
    })

    it('is position: relative to anchor the hit-area overlay', () => {
      expect(lines.some(l => l.startsWith('position: relative'))).toBe(true)
    })

    it('has a ::before overlay sized to the 44pt iOS minimum', () => {
      expect(beforeLines.length, '::before rule not found').toBeGreaterThan(0)
      expect(beforeLines.some(l => l.startsWith('position: absolute'))).toBe(true)
      expect(beforeLines.some(l => l.startsWith('width: 44px'))).toBe(true)
      expect(beforeLines.some(l => l.startsWith('height: 44px'))).toBe(true)
    })
  })

  describe('log-set sheet sticky save bar', () => {
    // Regression: the log form (usual ladder + PR card + plate calc) grew
    // taller than the 88svh sheet, pushing Save/Done below the fold — users
    // had to scroll to find Save and could close the sheet thinking the set
    // was logged. The action bar must stay pinned/visible at the sheet
    // bottom while the form scrolls behind it.
    const sheetLines = getRuleLines('.repMaxModal.logSetSheetForm')
    const barLines = getRuleLines('.logSetSheetForm .repMaxActions')

    it('form view is a flex column so the bar can pin to the sheet bottom', () => {
      expect(sheetLines.some(l => l.startsWith('display: flex'))).toBe(true)
      expect(sheetLines.some(l => l.startsWith('flex-direction: column'))).toBe(true)
    })

    it('moves the sheet bottom padding into the bar (bar sits flush)', () => {
      expect(sheetLines.some(l => l.startsWith('padding-bottom: 0'))).toBe(true)
      const pad = barLines.find(l => l.startsWith('padding:'))
      expect(pad, 'bar must own the safe-area bottom padding').toContain('safe-area-inset-bottom')
    })

    it('form children keep natural height (overflow scrolls, not compresses)', () => {
      const childLines = getRuleLines('.logSetSheetForm > *')
      expect(childLines.some(l => l.startsWith('flex-shrink: 0'))).toBe(true)
    })

    it('action bar is sticky at bottom: 0 with an opaque-enough backdrop', () => {
      expect(barLines.some(l => l.startsWith('position: sticky'))).toBe(true)
      expect(barLines.some(l => l.startsWith('bottom: 0'))).toBe(true)
      expect(barLines.some(l => l.startsWith('background:'))).toBe(true)
    })

    it('pins to the sheet bottom when content is short (margin-top: auto)', () => {
      expect(barLines.some(l => l.startsWith('margin: auto'))).toBe(true)
    })

    it('has a glass-off fallback without backdrop-filter', () => {
      const offLines = getRuleLines('[data-glass="off"] .logSetSheetForm .repMaxActions')
      expect(offLines.some(l => l.startsWith('background: var(--bg-elevated)'))).toBe(true)
      expect(offLines.some(l => l.startsWith('backdrop-filter: none'))).toBe(true)
    })
  })

  describe('prefers-reduced-transparency fallback (LIFT-680)', () => {
    // Regression: glass morphism is always on, but users who enable Reduce
    // Transparency (iOS/macOS/Windows) expect blur/translucency swapped for
    // solid surfaces. Without this media query, text over the always-on glass
    // stays hard to read on busy mesh backgrounds.

    // Extract the @media (prefers-reduced-transparency: reduce) block body.
    function getMediaBlock(query: string, source = css): string {
      const needle = '@media (' + query + ')'
      const idx = source.indexOf(needle)
      if (idx === -1) return ''
      const start = source.indexOf('{', idx) + 1
      let depth = 1
      let end = start
      while (depth > 0 && end < source.length) {
        if (source[end] === '{') depth++
        if (source[end] === '}') depth--
        end++
      }
      return source.slice(start, end - 1)
    }

    const block = getMediaBlock('prefers-reduced-transparency: reduce')

    it('declares a prefers-reduced-transparency: reduce media query', () => {
      expect(block.length, 'media block not found in index.css').toBeGreaterThan(0)
    })

    it('disables backdrop-filter on the glass surfaces', () => {
      // Every backdrop-filter declaration inside the block must be `none`.
      const filters = block.match(/(?<!-webkit-)backdrop-filter:[^;]+;/g) || []
      expect(filters.length).toBeGreaterThan(0)
      for (const f of filters) {
        expect(f).toContain('none')
      }
    })

    it('gives the tab bar and content cards a solid background', () => {
      expect(block).toMatch(/\.tabBar,[\s\S]*?\.calCard\s*\{[\s\S]*?background:\s*var\(--bg-secondary\)/)
    })

    it('gives modals and sheets a solid elevated background', () => {
      expect(block).toMatch(/\.confirmSheet\s*\{[\s\S]*?background:\s*var\(--bg-elevated\)/)
    })

    it('removes blur from scrim overlays', () => {
      for (const sel of ['.settingsOverlay', '.repMaxOverlay', '.kbOverlay', '.confirmOverlay']) {
        expect(block, `${sel} missing from reduced-transparency block`).toContain(sel)
      }
    })

    it('comes after the mobile backdrop-filter reduction block so it wins', () => {
      const mobileIdx = css.indexOf('@media (max-width: 768px)')
      const reduceIdx = css.indexOf('@media (prefers-reduced-transparency: reduce)')
      expect(mobileIdx).toBeGreaterThan(-1)
      expect(reduceIdx).toBeGreaterThan(mobileIdx)
    })

    it('PRBurst celebration backdrop has a reduced-transparency fallback', () => {
      const vue = getVueStyleBlock('PRBurst.vue')
      const prBlock = getMediaBlock('prefers-reduced-transparency: reduce', vue)
      expect(prBlock.length, 'PRBurst reduced-transparency block not found').toBeGreaterThan(0)
      expect(prBlock).toContain('backdrop-filter: none')
    })
  })
})

/**
 * Regression: the type scale must stay anchored to rem, not fixed px, so text
 * honors the user's preferred browser/OS text size and iOS Dynamic Type
 * (WCAG 1.4.4 Resize Text, AA — LIFT-988). A fixed-px scale ignores text-only
 * zoom, forcing low-vision users into full-page pinch-zoom + horizontal scroll.
 */
describe('type scale is rem-anchored (WCAG 1.4.4 — LIFT-988)', () => {
  const fontTokens = [
    '--font-caption2', '--font-caption1', '--font-footnote', '--font-subhead',
    '--font-callout', '--font-body', '--font-headline', '--font-title3',
    '--font-title2', '--font-title1', '--font-lg-title',
    '--font-display-sm', '--font-display', '--font-display-lg',
  ]

  for (const token of fontTokens) {
    it(`${token} is defined in rem, not px`, () => {
      const decl = css.match(new RegExp(`${token}:\\s*([^;]+);`))
      expect(decl, `${token} definition not found`).not.toBeNull()
      const value = decl![1].trim()
      expect(value, `${token} should be rem-based`).toMatch(/rem$/)
      expect(value, `${token} must not use a fixed px size`).not.toMatch(/px/)
    })
  }

  it('does not pin the root font-size, so 1rem tracks the user preference', () => {
    // A fixed `html { font-size: 16px }` would defeat rem-based scaling.
    expect(css).not.toMatch(/\bhtml\s*\{[^}]*font-size:\s*\d+px/)
  })
})

/**
 * The same rule, over every stylesheet the app ships (LIFT-1460).
 *
 * LIFT-988 rem-anchored the scale and guarded it — but only inside
 * `src/index.css`. Scoped component styles are a second stylesheet with equal
 * standing, and 49 declarations across 11 screens had gone straight to px
 * there, so a reader at 150–200% text got a recovery widget and three charts
 * that did not grow at all while the global chrome around them did. The drift
 * was visible inside a single block: `WorkoutCompleteView`'s `.wcMicrolabel`
 * used `var(--font-caption2)` and the adjacent `.wcStatKey` hardcoded 10px.
 *
 * DERIVED, not enumerated: the sources come out of a filesystem walk, so a
 * `.vue` or `.css` added tomorrow is covered the day it lands. A hardcoded
 * file list is how the original rule came to pin exactly one of the app's ~90
 * stylesheets, and it is why `src/views/` — which holds the onboarding
 * wordmark and the AI-coach sheet — was never in scope at all.
 *
 * `font` shorthands count. Three of `WorkoutCompleteView`'s seven offenders
 * were `font: 500 10px / 1 var(--ff-mono)`, which a `font-size:`-only regex
 * cannot see.
 *
 * ONE exemption, and it is a pin rather than a pass: the share cards render
 * into a fixed 360px surface that html-to-image rasterises, so their text must
 * NOT track the reader's text preference or the exported PNG would reflow.
 */
describe('component stylesheets are rem-anchored too (WCAG 1.4.4 — LIFT-1460)', () => {
  const SRC = resolve(__dirname, '../..')
  const REPO = resolve(SRC, '..')

  /** Fixed-size export surface: px there is correct. See the assertion below. */
  const CARD_DIR = 'src/components/share/cards/'
  /** The one px declaration outside CARD_DIR, pinned to its shareImage.ts twin. */
  const WATERMARK_SELECTOR = '.spWatermark'

  function collectCssFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue
      const full = resolve(dir, entry.name).replace(/\\/g, '/')
      if (entry.isDirectory()) out.push(...collectCssFiles(full))
      else if (entry.name.endsWith('.css')) out.push(full)
    }
    return out
  }

  const stripComments = stripCssComments

  /**
   * Drop `var(--x, fallback)` references. A fallback only applies when the
   * token is undefined, which never happens here — flagging `var(--font-
   * callout, 14px)` would be a false positive. Repeated so nested vars unwind.
   */
  function stripVars(value: string): string {
    let out = value
    for (let i = 0; i < 8; i++) {
      const next = out.replace(/var\([^()]*\)/g, '')
      if (next === out) break
      out = next
    }
    return out
  }

  type Decl = { file: string; selector: string; prop: string; raw: string }

  /** Every `font-size:` / `font:` declaration, keyed to its innermost rule. */
  function collectFontDecls(source: string, file: string): Decl[] {
    const out: Decl[] = []
    // Innermost-rule match: the inner `[^{}]*` cannot span a nested block, so
    // an @media/@supports prelude never captures as a selector while the rules
    // inside it still do.
    for (const rule of stripComments(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const d of rule[2].matchAll(/(?:^|;)\s*(font-size|font)\s*:\s*([^;]+)/g)) {
        out.push({ file, selector: rule[1].trim().replace(/\s+/g, ' '), prop: d[1], raw: d[2].trim() })
      }
    }
    return out
  }

  const decls: Decl[] = []
  for (const file of [...collectVueFiles(SRC), ...collectCssFiles(SRC)]) {
    const content = readFileSync(file, 'utf-8')
    const rel = relative(REPO, file).replace(/\\/g, '/')
    const source = file.endsWith('.vue') ? allVueStyleBlocks(content) : content
    if (source.trim()) decls.push(...collectFontDecls(source, rel))
  }

  const hasPx = (raw: string) => /[\d.]+px/.test(stripVars(raw))

  it('found the declarations to check — in components, views AND cards', () => {
    // Non-vacuity. A walk or regex that stopped matching would turn the checks
    // below into assertions about an empty list, which is the failure mode this
    // whole file exists to prevent (LIFT-1412).
    expect(decls.length).toBeGreaterThan(300)
    expect(decls.some((d) => d.file === 'src/index.css')).toBe(true)
    expect(decls.some((d) => d.file.includes('/views/'))).toBe(true)
    expect(decls.some((d) => d.file.startsWith(CARD_DIR))).toBe(true)
    // The `font` shorthand really is reachable — three of LIFT-1460's offenders
    // were shorthands, and a `font-size:`-only scan saw none of them.
    expect(decls.some((d) => d.prop === 'font')).toBe(true)
    // And the px detector fires on the shapes that shipped, while the var
    // fallback (always resolved in practice) is correctly ignored.
    expect(hasPx('500 10px / 1 var(--ff-mono)')).toBe(true)
    expect(hasPx('clamp(52px, 17vw, 72px)')).toBe(true)
    expect(hasPx('var(--font-callout, 14px)')).toBe(false)
    expect(hasPx('var(--font-caption2)')).toBe(false)
    expect(hasPx('0.625rem')).toBe(false)
  })

  it('no font-size or font shorthand outside the share cards uses a fixed px value', () => {
    const offenders = decls
      .filter((d) => !d.file.startsWith(CARD_DIR))
      .filter((d) => !d.selector.split(',').some((s) => s.trim() === WATERMARK_SELECTOR))
      .filter((d) => hasPx(d.raw))
      .map((d) => `${d.file} \`${d.selector}\` ${d.prop}: ${d.raw}`)

    expect(
      offenders,
      'fixed-px text ignores the reader\'s browser/OS text size (WCAG 1.4.4). '
        + 'Use the nearest --font-* token, or a rem equivalent (9px = 0.5625rem, '
        + `10px = 0.625rem, 14px = 0.875rem):\n${offenders.join('\n')}`,
    ).toEqual([])
  })

  it('every --font-* token a component reaches for resolves to a real px size', () => {
    // The other half of the conversion. Swapping `13px` for
    // `var(--font-footnote)` only holds if the token exists — a typo'd or
    // retired token silently resolves to the *initial* value (medium, ~16px)
    // and there is no error anywhere, which is how `--bg-tertiary` rendered
    // transparent in all 20 theme variants for months (LIFT-1094). The
    // existing token-resolution test reads index.css alone, so until now
    // nothing checked the references scoped component styles make.
    const declared = new Map<string, string>()
    for (const m of stripComments(css).matchAll(/(--font-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      declared.set(m[1], m[2].trim())
    }
    expect(declared.size, 'no --font-* tokens parsed out of index.css').toBeGreaterThan(10)

    const unresolved: string[] = []
    for (const d of decls) {
      if (d.file === 'src/index.css') continue
      for (const ref of d.raw.matchAll(/var\(\s*(--font-[a-z0-9-]+)\s*[,)]/gi)) {
        const size = declared.get(ref[1])
        if (size === undefined) unresolved.push(`${d.file} \`${d.selector}\` → ${ref[1]} is not declared`)
        else if (!/^[\d.]+rem$/.test(size)) unresolved.push(`${d.file} \`${d.selector}\` → ${ref[1]} is \`${size}\`, not rem`)
      }
    }
    expect(unresolved, unresolved.join('\n')).toEqual([])

    // Non-vacuity: the components really do reference the tokens this PR moved
    // them onto, so the loop above is checking something.
    const referenced = new Set(
      decls.filter((d) => d.file !== 'src/index.css')
        .flatMap((d) => [...d.raw.matchAll(/var\(\s*(--font-[a-z0-9-]+)/gi)].map((m) => m[1])),
    )
    for (const t of ['--font-caption2', '--font-caption1', '--font-footnote', '--font-subhead']) {
      expect(referenced.has(t), `${t} is not referenced by any component`).toBe(true)
    }
  })

  it('the share cards are still the fixed-size surface the exemption is for', () => {
    // The exemption is scoped to a directory, so it must not be allowed to
    // outlive the reason for it. These cards are rendered at a fixed 360px and
    // rasterised by html-to-image; if that stops being true, px stops being
    // correct there and this exemption has to be revisited rather than kept.
    const picker = readFileSync(resolve(SRC, 'components/share/SharePickerSheet.vue'), 'utf-8')
    expect(picker).toMatch(/\.spThumbInner\s*\{[^}]*width:\s*360px/)
    expect(picker).toMatch(/cardComponent\(/)
    expect(decls.filter((d) => d.file.startsWith(CARD_DIR) && hasPx(d.raw)).length).toBeGreaterThan(20)
  })

  it('the preview watermark matches the px size shareImage.ts exports', () => {
    // .spWatermark sits INSIDE that 360px surface and is a copy of
    // createWatermarkElement(), which builds an inline style string and so can
    // read no stylesheet. Pinning the two together is what makes the exemption
    // self-justifying: change one and this fails, rather than letting the
    // preview silently stop matching the PNG.
    const picker = readFileSync(resolve(SRC, 'components/share/SharePickerSheet.vue'), 'utf-8')
    const shareImage = readFileSync(resolve(SRC, 'lib/shareImage.ts'), 'utf-8')

    const inCss = stripComments(picker).match(/\.spWatermark\s*\{[^}]*font-size:\s*([\d.]+px)/)
    const inTs = shareImage.match(/'font-size:\s*([\d.]+px)'/)
    expect(inCss, '.spWatermark font-size not found in SharePickerSheet.vue').not.toBeNull()
    expect(inTs, "font-size not found in shareImage.ts's createWatermarkElement()").not.toBeNull()
    expect(inCss![1]).toBe(inTs![1])
  })
})

describe('Custom-property token definitions', () => {
  // Every design token consumed via var(--x) must be declared somewhere in
  // index.css (a :root block or a theme block). A reference with no matching
  // declaration and no fallback silently resolves to the initial value —
  // `background: var(--bg-tertiary)` rendered transparent in all 20 theme
  // variants for months because the token was never defined (LIFT-1094).
  const definedTokens = new Set<string>()
  for (const m of css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) {
    definedTokens.add(m[1])
  }

  it('parsed a non-trivial set of token definitions', () => {
    // Guards the test itself: if the regex silently matched nothing, the
    // undefined-reference check below would pass vacuously.
    expect(definedTokens.size).toBeGreaterThan(20)
    expect(definedTokens.has('--bg-hover')).toBe(true)
  })

  it('every var(--token) reference resolves to a declared token', () => {
    const undefinedRefs = new Set<string>()
    // Capture the token name up to a comma (fallback) or the closing paren.
    for (const m of css.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)\s*[,)]/g)) {
      const token = m[1]
      // A reference carrying its own fallback (var(--x, y)) degrades
      // gracefully, so only flag bare references.
      const hasFallback = m[0].includes(',')
      if (!hasFallback && !definedTokens.has(token)) {
        undefinedRefs.add(token)
      }
    }
    expect(
      [...undefinedRefs],
      `undefined CSS custom properties referenced without a fallback: ${[...undefinedRefs].join(', ')}`,
    ).toEqual([])
  })

  it('does not reintroduce the undefined --bg-tertiary token', () => {
    // Pin the specific token that regressed so the fix cannot silently revert.
    expect(css.includes('var(--bg-tertiary)')).toBe(false)
    expect(definedTokens.has('--bg-tertiary')).toBe(false)
  })

  // --- .vue <style> blocks (#1261) ---
  // The check above reads index.css and nothing else, which is exactly why a
  // `var(--card-bg)` typo in index.css was caught on sight while the identical
  // one in StarterPickerFlow.vue survived: component <style> blocks consume the
  // same global tokens but were never in scope. The guard has to cover every
  // file that can CONSUME a token, not just the file that declares them.
  const vueFiles = collectVueFiles(resolve(__dirname, '../..'))

  it('found the .vue files to scan', () => {
    // Guards the sweep itself: an empty or components-only file list would let
    // the undefined-reference check below pass vacuously.
    expect(vueFiles.length).toBeGreaterThan(20)
    expect(vueFiles.some((f) => f.endsWith('StarterPickerFlow.vue'))).toBe(true)
    // The walk must recurse — these two live outside src/components/.
    expect(vueFiles.some((f) => f.includes('/views/'))).toBe(true)
    expect(vueFiles.some((f) => f.includes('/share/'))).toBe(true)
  })

  it('every var(--token) reference in a .vue <style> block resolves to a declared token', () => {
    const offenders: string[] = []

    for (const file of vueFiles) {
      const style = allVueStyleBlocks(readFileSync(file, 'utf-8'))
      if (!style.trim()) continue

      // A component may declare its own local tokens; those resolve too.
      const resolvable = new Set(definedTokens)
      for (const m of style.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) resolvable.add(m[1])

      const undefinedRefs = new Set<string>()
      for (const m of style.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)\s*[,)]/g)) {
        // A reference carrying its own fallback (var(--x, y)) degrades
        // gracefully, so only flag bare references.
        const hasFallback = m[0].includes(',')
        if (!hasFallback && !resolvable.has(m[1])) undefinedRefs.add(m[1])
      }
      if (undefinedRefs.size > 0) {
        offenders.push(`${relative(resolve(__dirname, '../..'), file)}: ${[...undefinedRefs].join(', ')}`)
      }
    }

    expect(
      offenders,
      `undefined CSS custom properties referenced without a fallback:\n${offenders.join('\n')}`,
    ).toEqual([])
  })

  it('does not reintroduce the undefined --card-bg or --text-tertiary tokens', () => {
    // Pin the two tokens that regressed in StarterPickerFlow.vue. They failed
    // differently, which is why neither surfaced as an obvious break:
    // `background` is not inherited, so --card-bg resolved to transparent (no
    // track behind the progress fill); `color` IS inherited, so --text-tertiary
    // made captions silently adopt their parent's color instead of de-emphasizing.
    const allStyles = vueFiles.map((f) => allVueStyleBlocks(readFileSync(f, 'utf-8'))).join('\n')
    for (const token of ['--card-bg', '--text-tertiary']) {
      expect(allStyles.includes(`var(${token})`), `${token} referenced but never declared`).toBe(false)
      expect(css.includes(`var(${token})`), `${token} referenced but never declared`).toBe(false)
      expect(definedTokens.has(token)).toBe(false)
    }
  })
})

/**
 * iOS focus-zoom floor (LIFT-1376).
 *
 * iOS Safari zooms the whole page when a form control smaller than 16px takes
 * focus, and never zooms back out. index.html used to suppress that with
 * `maximum-scale=1.0, user-scalable=no` — which also blocks pinch-zoom, a WCAG
 * 2.1 AA failure on 1.4.4 and 1.4.10. Lifting the lock (see the viewport pin in
 * metaRegression.test.ts) hands the zoom-on-focus behaviour back, so the floor
 * has to be met by the controls themselves: seven of them computed under 16px
 * and would have started yanking the layout on every tap.
 *
 * DERIVED, not enumerated. A hardcoded class list would only ever pin the
 * inputs that existed the day it was written, and the two halves of this fix
 * live in different files — the next input added with a `--font-subhead` label
 * style would silently re-break zoom-free focus with the meta tag still (and
 * correctly) permissive. So the controls come out of the .vue templates and the
 * sizes out of the stylesheets, and a new control with no font-size rule at all
 * fails too: form controls do NOT inherit `body`'s font-size, they fall back to
 * the UA default (~13px), which is under the floor.
 *
 * Deliberately stricter than the real cascade: EVERY rule that can style a
 * control must clear 16px, not just whichever one happens to win. Resting a
 * WCAG floor on source order is how `.wtTagManagerInput` came to carry a dead
 * 15px declaration that only looked harmless because `.repMaxInput` sits
 * further down the file.
 */
describe('iOS focus-zoom floor: text controls are at least 16px (LIFT-1376)', () => {
  const SRC = resolve(__dirname, '../..')
  const MIN_PX = 16
  const ROOT_PX = 16 // 1rem at the default root size, which index.css never pins

  // --- font-size values, resolved to px ------------------------------------

  const stripComments = stripCssComments

  const fontTokens = new Map<string, number>()
  for (const m of stripComments(css).matchAll(/(--font-[a-z0-9-]+)\s*:\s*([\d.]+)(rem|px)\s*;/gi)) {
    fontTokens.set(m[1], m[3].toLowerCase() === 'rem' ? parseFloat(m[2]) * ROOT_PX : parseFloat(m[2]))
  }

  /** px for a font-size value, or null when it can't be resolved statically. */
  function toPx(value: string): number | null {
    const varRef = value.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/i)
    if (varRef) return fontTokens.get(varRef[1]) ?? null
    const unit = value.match(/^([\d.]+)(rem|px|em)$/i)
    if (!unit) return null
    const n = parseFloat(unit[1])
    return unit[2].toLowerCase() === 'px' ? n : n * ROOT_PX
  }

  // --- font-size declarations, keyed by the file they can reach ------------
  // Every .vue <style> block in this app is `scoped`, so a component's rules
  // only ever style that component. index.css is the global sheet.

  type FontRule = { selector: string; raw: string; px: number | null; origin: string; scope: string | null }
  const fontRules: FontRule[] = []

  function collectFontRules(source: string, origin: string, scope: string | null): void {
    // Innermost-rule match: the inner `[^{}]*` can't span a nested block, so an
    // at-rule prelude (@media/@supports) never captures as a selector while the
    // rules inside it still do.
    for (const m of stripComments(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decl = m[2].match(/(?:^|;)\s*font-size\s*:\s*([^;]+)/)
      if (!decl) continue
      const raw = decl[1].trim()
      for (const selector of m[1].split(',')) {
        fontRules.push({ selector: selector.trim(), raw, px: toPx(raw), origin, scope })
      }
    }
  }

  collectFontRules(css, 'src/index.css', null)

  // --- the controls themselves, out of the templates -----------------------

  // Types that never open a text-entry keyboard, so never trigger focus zoom.
  const EXEMPT_TYPES = new Set([
    'range', 'checkbox', 'radio', 'file', 'hidden', 'submit', 'reset', 'button', 'image',
  ])

  type Control = { file: string; line: number; tag: string; type: string; classes: string[] }
  const controls: Control[] = []

  const templateFiles = [...collectVueFiles(SRC), resolve(SRC, '../index.html').replace(/\\/g, '/')]
  for (const file of templateFiles) {
    const content = readFileSync(file, 'utf-8')
    const rel = relative(resolve(SRC, '..'), file).replace(/\\/g, '/')

    if (file.endsWith('.vue')) {
      const style = allVueStyleBlocks(content)
      if (style.trim()) collectFontRules(style, rel, file)
    }

    for (const m of content.matchAll(/<(input|textarea|select)\b([^>]*?)\/?>/g)) {
      const attrs = m[2]
      // A bound :type is unresolvable here; assume the zooming case.
      const type = m[1] === 'input' ? (attrs.match(/\btype="([^"]*)"/)?.[1] ?? 'text') : m[1]
      if (EXEMPT_TYPES.has(type)) continue
      controls.push({
        file: rel,
        line: content.slice(0, m.index).split('\n').length,
        tag: m[1],
        type,
        classes: (attrs.match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean),
      })
    }
  }

  /** Does `selector` style `c`? Conservative: unresolvable qualifiers say no. */
  function ruleMatches(selector: string, c: Control): boolean {
    if (selector.startsWith('@') || selector.includes('::')) return false
    // Only the rightmost compound selector describes the element itself.
    const compound = selector.split(/\s*[>+~]\s*|\s+/).filter(Boolean).pop()
    if (!compound) return false
    const bare = compound.replace(/:[a-z-]+(\([^)]*\))?/gi, '')
    const classes = [...bare.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((x) => x[1])
    if (classes.length === 0) return false
    const rest = bare.replace(/\.[A-Za-z0-9_-]+/g, '')
    // An id or attribute qualifier can't be resolved from the template alone.
    if (rest.includes('#') || rest.includes('[')) return false
    const tag = rest.match(/^[a-z][a-z0-9-]*/i)?.[0]
    if (tag && tag.toLowerCase() !== c.tag) return false
    return classes.every((cl) => c.classes.includes(cl))
  }

  it('found the controls and the font tokens to check them against', () => {
    // Guards the derivation: a regex that stopped matching would turn the
    // check below into an assertion about an empty list.
    expect(fontTokens.get('--font-callout')).toBe(16)
    expect(fontTokens.get('--font-subhead')).toBe(15)
    expect(controls.length).toBeGreaterThan(20)
    expect(fontRules.length).toBeGreaterThan(100)
    // One from index.css, one from a scoped component block, one from a view.
    expect(controls.some((c) => c.classes.includes('wtSearchInput'))).toBe(true)
    expect(controls.some((c) => c.classes.includes('recDaysInput'))).toBe(true)
    expect(controls.some((c) => c.classes.includes('authInput'))).toBe(true)
    // The date overlay is invisible but still takes focus — it must be in scope.
    expect(controls.some((c) => c.type === 'date')).toBe(true)
  })

  it('every focusable text control computes to at least 16px', () => {
    const offenders: string[] = []

    for (const c of controls) {
      const where = `${c.file}:${c.line} <${c.tag} type="${c.type}" class="${c.classes.join(' ') || '(none)'}">`
      const matched = fontRules.filter((r) => (r.scope === null || r.origin === c.file) && ruleMatches(r.selector, c))

      if (matched.length === 0) {
        offenders.push(`${where} — no font-size rule; form controls do not inherit body's, so this lands on the UA default (~13px)`)
        continue
      }
      for (const r of matched) {
        if (r.px === null) {
          offenders.push(`${where} — ${r.origin} \`${r.selector}\` font-size: ${r.raw} cannot be resolved to px`)
        } else if (r.px < MIN_PX) {
          offenders.push(`${where} — ${r.origin} \`${r.selector}\` font-size: ${r.raw} = ${r.px}px, under the ${MIN_PX}px floor`)
        }
      }
    }

    expect(
      offenders,
      `controls under the iOS focus-zoom floor (raise them to var(--font-callout); never re-add user-scalable=no):\n${offenders.join('\n')}`,
    ).toEqual([])
  })
})

/**
 * A worded load gets word-sized type on the fixed share canvas (#1385).
 *
 * `SessionBestSet.load.value` is "225" on most days and the ten-letter word
 * "Bodyweight" on a plain-pull-up day. The three hero cards give that slot
 * 68–110px because it normally holds three digits, and they are 360px-wide
 * surfaces rasterised offscreen — there is no viewport to reflow against and
 * no user to see the overflow before the PNG is posted, so the word has to be
 * sized down deliberately. `BestSetStory` additionally sets `white-space:
 * nowrap`, which turns an overflow into text running clean off the card.
 *
 * Neither half is visible to a render test: happy-dom has no layout engine, so
 * `cardRender.test.ts` can prove a card says "Bodyweight" while it sits
 * entirely outside the frame. The pairs are DERIVED from the templates' own
 * `loadIsWord` bindings, so a fourth card that adopts the pattern is covered
 * by adopting it.
 */
describe('worded loads are sized for the fixed share canvas (#1385)', () => {
  const CARDS_DIR = resolve(__dirname, '../../components/share/cards')

  /** `class="bsWeight" :class="{ bsWeightWord: loadIsWord }"` → the pair. */
  const WORD_BINDING = /class="(\w+)"\s+:class="\{\s*(\w+):\s*loadIsWord\s*\}"/g

  const withoutComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')

  const pairs = readdirSync(CARDS_DIR)
    .filter((f) => f.endsWith('.vue'))
    .flatMap((file) => {
      const content = readFileSync(resolve(CARDS_DIR, file), 'utf-8')
      return [...content.matchAll(WORD_BINDING)].map((m) => ({
        file,
        content,
        base: m[1],
        word: m[2],
      }))
    })

  /** The px `font-size` a scoped rule declares, or null. */
  function fontSizePx(content: string, selector: string): number | null {
    const rule = withoutComments(content).match(
      new RegExp(`\\.${selector}\\s*\\{[^}]*?font-size:\\s*([\\d.]+)px`),
    )
    return rule ? Number(rule[1]) : null
  }

  it('finds the hero cards that word their load', () => {
    // Non-vacuity: a binding rename would otherwise leave this suite scanning
    // nothing while the assertion below passes over an empty list.
    expect(pairs.map((p) => p.file).sort()).toEqual([
      'BestSetCard.vue',
      'BestSetStory.vue',
      'PrFocusCard.vue',
    ])
  })

  it('gives every one of them a materially smaller word size', () => {
    const offenders: string[] = []
    for (const { file, content, base, word } of pairs) {
      const basePx = fontSizePx(content, base)
      const wordPx = fontSizePx(content, word)
      if (basePx === null) offenders.push(`${file} — .${base} declares no px font-size`)
      else if (wordPx === null) offenders.push(`${file} — .${word} is bound but declares no px font-size`)
      // "Bodyweight" runs ~5x its font size wide in the display face, and the
      // roomiest of these canvases gives the slot 296px against a numeral tier
      // sized for three digits — so at most HALF that tier keeps the word on
      // the card with margin, and is the floor this pins.
      else if (wordPx > basePx / 2) {
        offenders.push(
          `${file} — .${word} is ${wordPx}px against .${base}'s ${basePx}px; "Bodyweight" overflows the 360px canvas`,
        )
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })
})

describe('motion', () => {
  const srcRoot = resolve(__dirname, '../..')
  const vueFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? vueFiles(resolve(dir, e.name)) : e.name.endsWith('.vue') ? [resolve(dir, e.name)] : [])
  const token = (name: string) => Number(css.match(new RegExp(`${name}:\\s*(\\d+)ms`))?.[1])

  // Derived, not listed: a new modal that skips the wrapper would snap shut
  // while every sibling animates, and nothing behavioural would notice.
  it('every conditional .repMaxOverlay leaves through <Transition name="overlay">', () => {
    let seen = 0
    const bare: string[] = []
    for (const file of vueFiles(srcRoot)) {
      const src = readFileSync(file, 'utf-8').replace(/<!--[\s\S]*?-->/g, '')
      for (const m of src.matchAll(/<div\b[^>]*\bclass="repMaxOverlay\b[^>]*>/g)) {
        if (!/\bv-if=/.test(m[0])) continue
        seen++
        if (!/<Transition name="overlay">\s*$/.test(src.slice(0, m.index))) bare.push(relative(srcRoot, file))
      }
    }
    expect(seen).toBeGreaterThanOrEqual(8)
    expect(bare).toEqual([])
  })

  it('a leaving overlay lets taps through, and outlives its panel', () => {
    const overlay = getRuleLines('.repMaxOverlay.overlay-leave-active')
    expect(overlay).toContain('pointer-events: none;')
    for (const sel of [
      '.repMaxOverlay.overlay-leave-active',
      '.repMaxOverlay.overlay-leave-active > *',
      '.repMaxOverlay.overlay-leave-active > .repMaxModal.logSetSheet',
    ]) {
      expect(getRuleLines(sel).find(l => l.startsWith('animation:')), sel).toContain('var(--dur-exit)')
    }
    expect(token('--dur-exit')).toBeGreaterThan(0)
    expect(token('--dur-exit')).toBeLessThan(token('--dur-enter'))
  })

  it('shared sheet and exit keyframes never animate `transform`, which the swipe gesture owns (LIFT-1463)', () => {
    for (const name of ['sheetSlideUp', 'sheetSlideDown', 'panelOut']) {
      const frames = getKeyframes(name)
      expect(frames, name).not.toBe('')
      expect(frames, name).not.toMatch(/\btransform\s*:/)
      expect(css.split(`@keyframes ${name} {`).length - 1, `${name} defined once`).toBe(1)
    }
  })

  it('the tab pill and the rest-timer bar move on the compositor, not through layout', () => {
    for (const sel of ['.tabIndicator', '.wtRestBarProgress']) {
      const transition = getRuleLines(sel).find(l => l.startsWith('transition:'))
      expect(transition, sel).toMatch(/^transition: transform /)
    }
  })
})

describe('sheets fit above the iOS keyboard', () => {
  // iOS lays the keyboard over the page without resizing it, so a sheet sized in
  // svh alone keeps its Save button underneath the keys. Layout itself is measured
  // in e2e/ios-keyboard-flow.spec.ts; this pins every overlay that can hold a
  // text field to the rule.
  it('matches each overlay to the visible area', () => {
    const rule = css.match(/((?:html\.keyboard-fit [^{]+Overlay,?\s*)+)\{([^}]+)\}/)!
    for (const overlay of ['.repMaxOverlay', '.settingsOverlay', '.confirmOverlay']) {
      expect(rule[1]).toContain(overlay)
    }
    expect(rule[2]).toContain('var(--visible-top')
    expect(rule[2]).toContain('var(--visible-height')
  })

  it('keeps a focused control clear of the sticky Save bar (#1307)', () => {
    expect(getRuleLines('.repMaxModal.logSetSheetForm').some(l => l.startsWith('scroll-padding-bottom'))).toBe(true)
  })
})

describe('compact controls still have a 44px hit area (#1343, #1275, #1378)', () => {
  it.each(['.iosToggle', '.glassToggle', '.wtWarmupToggle', '.calWeekDayLogBtn', '.themeStatsClose'])('%s', (selector) => {
    const rule = getRuleLines(selector)
    const height = parseInt(rule.find(l => /^(min-)?height:/.test(l))!.split(':')[1])
    const inset = parseInt(getRuleLines(`${selector}::before`).find(l => l.startsWith('inset:'))!.split(':')[1])
    expect(rule).toContain('position: relative;')
    expect(height - 2 * inset).toBeGreaterThanOrEqual(44)
  })

  it('.iosStepperBtn is sized, because steppers sit edge to edge (#1278)', () => {
    expect(getRuleLines('.iosStepperBtn')).toContain('height: 44px;')
    // The value's line-height is the row height, so a wrapped "45 lbs" doubles it.
    expect(getRuleLines('.iosStepperValue')).toContain('white-space: nowrap;')
  })
})
