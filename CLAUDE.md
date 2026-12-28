# Logbook — Claude Guidelines

## About This Project
Logbook is Aaron Chung's primary portfolio project — a mobile-first PWA workout tracker. Aaron is an ex-AWS SDE2 targeting SWE roles at companies like Notion, Airtable, and Linear. This app needs to demonstrate engineering rigor and product taste.

**Naming (renamed from "Lift" on 2026-09-21).** The product is **Logbook**: `APP_NAME` in `src/lib/appMeta.ts` is the in-code source, and every user-visible surface (index.html meta/title/splash, the PWA manifest in `vite.config.js`, `CFBundleDisplayName` + the HealthKit usage strings in `ios/App/App/Info.plist` and `scripts/configure-ios.mjs`, the auth/onboarding wordmarks, share cards and watermark, legal copy, download filenames) says it. Machine identifiers deliberately keep the original codename `lift` and must NOT be renamed: the GitHub repo `aschung212/Lift`, the bundle ID `com.aschung212.lift` (App Store identity, and the HealthKit `sourceId` the Health sync matches on), the npm package name, the Supabase `project_id`, the App Store SKU `lift-ios`, the localStorage/IndexedDB/BroadcastChannel keys (`lift-custom-tags`, `lift-backup`, `lift-sync-journal`, `lift-sync`, …), the `lift-rest-timer` notification tag, the `lift-*` Vite plugin names, and the `LIFT-NNN` legacy issue prefix. Renaming a storage key would orphan every existing user's local data; renaming the bundle ID would make it a different app.

**Live:** spa-rho-sandy.vercel.app (THIS IS THE ONLY VALID DEPLOYMENT DOMAIN)
**Issues:** github.com/aschung212/Lift/issues (migrated from Linear on 2026-04-03)
**Deploy:** CI deploys master to Vercel after the DB migration lands (LIFT-1169) — git auto-deploy is off for master. Never push directly to master.

> **SEV1 RULE — Never fabricate external identifiers.** On 2026-04-02, the overnight builder hallucinated `liftracker.app` (a competitor's domain) as our canonical URL and it shipped to production. NEVER invent, guess, or fabricate URLs, domains, API keys, or external identifiers. The deployment domain is `spa-rho-sandy.vercel.app` — if you need it, read it from this file. If you cannot find an authoritative value for something, SKIP the task.

## Design Principles

Follow these in every UI decision:

1. **iOS HIG is the north star.** Every component should feel like it belongs in a native iOS app. Use Apple's Human Interface Guidelines as a checklist: 44pt touch targets, SF-style typography scale, progressive disclosure, grouped settings.

2. **No feature bloat.** Before adding a feature, ask: does this duplicate something that already exists? If tags already solve the problem, don't add templates. Every feature must earn its place. When in doubt, don't add it.

3. **Progressive disclosure.** Show the minimum needed at each level. Details expand on tap. Settings are grouped. Modals drill down, not sideways. The user should never see 10 options when 3 will do.

4. **Visual over verbal.** Surface information at the right moment through visual cues — tappable banners, color changes, badges, toasts — not through text-heavy explanations or separate screens.

5. **One interaction path, not three.** Enhance existing patterns rather than adding parallel ones. If there's already a way to do something, make that way better instead of creating an alternative.

6. **Consistent modal patterns.** Use bottom sheets for settings, centered modals for detail views, inline expansion only when the content is small. Don't mix paradigms within the same feature area.

## UI Change Checklist

Before committing any UI change, verify all of the following:

- [ ] Touch targets are 44pt minimum (buttons, toggles, tappable rows, icons)
- [ ] Uses theme CSS custom properties (`var(--color-*)`) — never hardcoded colors
- [ ] Text uses the app's type scale — no arbitrary font sizes
- [ ] Spacing uses the 4/8/12/16/24/32 scale — no arbitrary pixel values
- [ ] Modals use existing bottom-sheet or centered-modal pattern — no new modal paradigms
- [ ] No new navigation patterns introduced — stay consistent with existing tab/modal structure
- [ ] Component renders correctly in all 10 themes, both light and dark mode
- [ ] New interactive elements have appropriate aria attributes
- [ ] Animations use CSS transitions/animations, not JavaScript timers
- [ ] No layout shift when showing/hiding conditional elements — reserve space or position at end of row
- [ ] Scrollable content has `-webkit-overflow-scrolling: touch` where needed
- [ ] Icons are consistent with existing icon style (SVG stroke icons, 24x24 viewBox)

## Capacitor / Native iOS Readiness

Details: [`docs/architecture/native-ios.md`](docs/architecture/native-ios.md)

This app will be wrapped with Capacitor for the App Store. Keep all code compatible:

- No Web APIs unavailable in WKWebView (no Web Bluetooth, WebUSB, Web Serial, etc.)
- No browser-specific behavior (no `window.confirm()`, `window.prompt()`, `alert()` — use custom modals)
- Touch interactions only — no hover states as primary affordances (hover can enhance, never gate)
- Use `env(safe-area-inset-*)` for notch and home indicator spacing on all fixed/sticky elements
- No hard dependencies on browser URL bar, back button, or browser navigation
- localStorage and IndexedDB are available in Capacitor — these are safe to use
- The service worker is **disabled entirely on the native Capacitor build** (#532). WKWebView serves the web assets bundled in the `.ipa` and refreshes them via `cap sync`, so a Workbox SW is redundant and risks reload loops / stale caches. This is enforced in two layers: `useServiceWorker` skips `registerSW` at runtime when `isNative`, and `vite.config.js` sets `VitePWA({ disable: true })` when `CAPACITOR_BUILD=true`. **Always build the native bundle with `npm run cap:build`** (it sets that env var) — a plain `npm run build` would bundle a SW into the native app.
- Avoid `position: fixed` layouts that break when the iOS keyboard opens — use `visualViewport` API or bottom-sheet patterns that account for keyboard
- **The page owns the safe areas (#1423).** Keep `ios.contentInset: 'never'` and `Keyboard.resize: 'native'` in `capacitor.config.ts`. Other values lay the page out short or leave it shifted after the keyboard closes, and only a device or the Simulator shows it.
- **A native-only control is gated on the plugin being REGISTERED, not on `isNative` (#1423).** The old app-icon picker rendered on every native build while its Swift half did not exist, and logged `plugin is not implemented on ios` on every launch. Ask `Capacitor.isPluginAvailable` for any bridge whose native side lands separately, so the control appears when the plugin ships and never before.
- **Dev-only UI is gated on build mode, never on hostname (#1425).** The native app is served from `capacitor://localhost`, so a hostname check ships dev tools to users. Dev tools live in `src/views/DevToolsGroup.vue`, imported behind `import.meta.env.DEV || VITE_E2E`; no `location.hostname` reads outside `supabase.ts`.
- **`ios/` is committed and is the App Store build (#531).** `scripts/configure-ios.mjs` runs after every `cap sync` and re-applies the native settings, so change them there, not by hand in Xcode. Bump the store version in `package.json`, and archive from `master`. The privacy manifest must match the App Privacy answers in `docs/app-store/`.
- **A release build must say it is one (LIFT-1435).** `CAPACITOR_BUILD=true` must prefix both halves of `cap:build`, because an env prefix covers one command. `guard:native-config` then checks the emitted `capacitor.config.json` for a live-reload `server.url`. It cannot run in CI. Tests evaluate the config, in both directions.
- **The iOS build shows no payment links, stays portrait, and must carry a backend (#1636, #1443).** Sponsor links are web only (`!isNative`), `Info.plist` lists portrait alone, the status bar follows `<html data-mode>`, and `guard:native-config` fails a bundle with no hosted Supabase URL.
- **Check the bundle that ships, not its source (LIFT-1454).** `guard:dev-surface --native` scans the copied native tree after `cap sync`, and fails if there is no bundle to scan. A new platform goes in `NATIVE_PLATFORMS`.
- **Do not set `ios.scheme` (#1442).** It names the Xcode build scheme, not a URL scheme, and the only one is `App`. The WebView origin is `server.iosScheme`, left at its default, so the origin is `capacitor://localhost`. A test must derive a value like this, not restate it.

## iOS Compliance

Details: [`docs/architecture/accessibility.md`](docs/architecture/accessibility.md)

This app targets iOS App Store via Capacitor. Every UI element must meet Apple's Human Interface Guidelines:

- **44pt minimum touch targets.** Buttons, toggles, tappable rows, icon buttons — all must be at least 44x44pt. Existing regression tests enforce this for known violations. When adding new interactive elements, verify and add a test. Two ways to reach 44pt, and the choice is not free: size the element (`min-height: 44px`) by default, or keep a compact visual and extend the hit area with an absolutely-positioned transparent `::before` (`.logSetFieldClear`). The overlay is only safe for a control ringed by inert whitespace — for controls that **tile**, like the `.wtTagPickerChip` rows (#990), overlays butt against each other and a near-miss activates the neighbour instead of doing nothing, so size those instead.
- **Safe area insets.** All fixed/sticky elements must use `env(safe-area-inset-*)`. The Dynamic Island on newer iPhones hides content at the top. Test in PWA standalone mode — browser mode hides this issue.
- **WCAG 2.1 AA contrast** (`themeContrast.test.ts`). Each palette lives in one file, `src/themes/<id>.css`. `--text-muted`, `--danger` and `--success` are normal text and owe 4.5:1 on every resting surface; large text owes 3:1. Keep at least 1.0 of ratio between secondary and muted text. Words in the accent color use `--accent-text`; `--accent` is for fills and borders. Make text quieter with a quieter color, never with `opacity` (#1689).
- **Pinch-zoom stays enabled, so every text control is at least 16px (LIFT-1376).** That includes `type="date"` and `<select>`, and a control with no font-size rule fails too. If an input zooms on focus, raise its font size; never re-add the viewport lock.
- **No hover-gated interactions.** Touch-only. Hover can enhance but must never be the only way to access functionality.
- **Every `role="switch"` needs an accessible name that never changes (LIFT-1308, LIFT-1497).** Use `aria-labelledby` on the visible row label. State belongs in `aria-checked`, never in the name.
- **A custom `role="button"` carries `tabindex="0"`, `@keydown.enter`, `@keydown.space.prevent` and a `:focus-visible` outline together (LIFT-1305).** Use it only when it wraps no other control. If the card is only sometimes tappable, bind role and tabindex to that same flag.
- **A tap-to-reveal row is a real `<button aria-expanded aria-label>` with its actions as siblings, not children (LIFT-1349).** The padding goes on the button so the whole row stays a 44px target, and the label stays the same when the row opens.
- **A chip that binds `wtTagChipActive` binds `aria-pressed` to the same expression (LIFT-1469).** Action chips have neither. Every `.wtTagFilterBar` is a labelled `role="group"`.

## Code Standards

- **TypeScript strict mode.** All new files must be `.ts` or `.vue` with `lang="ts"`. No `any` types unless absolutely necessary.
- **Conventional commits.** Format: `type: description (closes #NNN)` or `type(scope): description (#PR)`. Types: feat, fix, test, chore, docs, perf, refactor. (Project migrated from Linear to GitHub Issues on 2026-04-03; the old `LIFT-XXX` prefix is no longer used.)
- **ESLint clean.** Run `npm run lint` before committing. Zero errors allowed, warnings should be addressed.
- **No app-breaking changes.** Always run `npm test` and `npm run build` after changes. If tests fail, fix them before moving on.

## Testing Philosophy

Tests are not just for coverage — they prevent specific classes of regression:

- **CSS structural tests** (`cssRegression.test.ts`) — verify properties are in the correct CSS rule (not accidentally moved between base/override rules)
- **Meta tag tests** (`metaRegression.test.ts`) — pin all URLs to the real deployment domain, block hallucinated domains
- **WCAG contrast audit** (`themeContrast.test.ts`) — every theme variant checked against AA minimums
- **Manifest tests** (`manifestRegression.test.ts`) — verify PWA manifest fields and screenshot assets exist
- **Spacing scale tests** — enforce the 4/8/12/16/24/32 scale, flag off-scale values
- **RLS invariant** (`architecturalInvariants.test.ts`, LIFT-1130) — scans `supabase/migrations` and fails the build if any `create table` lacks a matching `enable row level security`, or if a `user_id`-scoped table has no `auth.uid()` policy. RLS is the *only* real tenant boundary (the anon key ships in the client bundle), so **every new table MUST enable RLS and add its policies in the same migration** — a table without RLS silently exposes every user's rows.
- **Fixtures must not expire** (#1254). A test that reads the clock must pin it: freeze with `vi.setSystemTime`, then derive fixture dates from that frozen now (offsets, not literals), so it measures the window rather than the day it was written. A fixture with an absolute date once took `master` red months later and blocked every open PR.
- **Client-executable function invariant** (`architecturalInvariants.test.ts`): every function in `public` is callable over PostgREST, `SECURITY DEFINER` ones run past RLS, and Supabase's default privileges grant EXECUTE to `anon` and `authenticated` **by name**, so `revoke … from public` alone leaves both. A definer function may stay client-executable only if it takes its user from `auth.uid()` and touches no table clients are closed out of (RLS on, no policy). Anything else is revoked from `public, anon, authenticated` and granted to `service_role`. The test derives this from the migrations. The coach quota and spend functions are the case that made the rule: they take the budget as arguments, so whoever can call them sets it.
- **Data-safety drills** (`dataSafetyDrills.test.ts`, `dataSafetyRandom.test.ts`, [`docs/evals.md`](docs/evals.md)). Whole devices against one fake server; no set may be lost, doubled or changed. Run `npm run eval:data` after any change to sync, sign-in, import or delete, and turn a failing random history into a drill.
- **Policies are re-asserted, because production is not the migration history.** `20261226010000_reassert_row_level_security.sql` drops whatever policies each user table has and recreates the owner-only set, for the reason LIFT-1401 gives for triggers: the early files were baselined there, not run. A set must also reference an exercise its owner owns. The scheduled integration job's "tenant isolation" block runs the policies as two signed-in users, the only test that does, since everything else there is `service_role`.
- **Evals** (`npm run scorecard`, [`docs/evals.md`](docs/evals.md)). Scores the one-tap rate by replaying histories through the real suggestion code, plus speed, download size, contrast as drawn and how much code there is. Run it before and after a change to the logging flow or suggestions. The invented lifters' scores are held by `npm test`; raise `scripts/evals/baseline.json` in the commit that improves one. Never commit a real export.
- **CI pins** (`supplyChainPins.test.ts`, #1372): every action is pinned to a commit and no tool runs at `latest`, in any workflow, since the production jobs hold the Vercel and Supabase credentials. The CLI versions are bumped by hand. **A Dependabot auto-merge starts no CI run**, because it merges with `GITHUB_TOKEN`; `deploy-untested-master.yml` finds such a merge within about three hours and starts CI, which tests and deploys it like a push. So no job in `ci.yml` may be limited to `push` events.
- **A migration may not assume any object it does not create (LIFT-1397).** Production's schema is not the migration history. Guard `enable`/`disable trigger` with a `pg_trigger` check, use `drop … if exists`, and keep a backfill from bumping `updated_at`, or it reverts unsynced edits.
- **Production keep-alive** (`supabase-keepalive.yml`, #1651). Supabase pauses a free project after about a week of little use. The job must read a real table.
- **Real-database suite** (`supabaseIntegration.test.ts`, #1283). Runs nightly, never on pull requests. It must create a real auth user, since a made-up id fails the foreign key; cleanup deletes that user and the rows follow.


Most tests run under **happy-dom** (`vitest.config.js`), which has no layout engine — `offsetHeight`/`scrollTop`/`getBoundingClientRect` report 0. Layout- and gesture-sensitive composables (`useSwipeToDismiss`, `useFocusTrap`, viewport logic) additionally get a real-Chromium **Browser Mode** suite: `*.browser.test.ts` files run under `vitest.browser.config.js` via `npm run test:browser` (opt-in; `@vitest/browser`/`playwright` kept out of the lockfile like lhci). The default suite excludes the `*.browser.test.ts` glob. See `docs/browser-mode-testing.md`.

Every bug fix must include a regression test in the SAME commit. Before writing the test, ask: why didn't existing tests catch this? If it's a new class of failure, add a new test category.

## Settled Patterns (do not redesign)

These patterns were reached through multiple iterations of user testing. Do not refactor or "improve" them without explicit user request.

- **Set logging modal layout:** Title (exercise name) → date subtitle (tappable) → Suggestions drawer (consolidated ladder / intensity lenses, see Architecture Notes) → contextual e1RM/PR-target card → weight/reps side-by-side → plate calculator → Save/Done buttons. Buttons must always be last. The modal stays open after saving with fields cleared for the next set. Weight input auto-focuses after save. Modal is anchored to top of screen (`align-items: flex-start`) so inputs stay above the keyboard. Save/Done live in a sticky action bar pinned to the bottom of the log sheet (`.logSetSheetForm .repMaxActions` — flex-column sheet, `margin-top: auto`, `position: sticky`) so they are always visible without scrolling; form content scrolls behind the frosted bar. Do not move the buttons back into the scroll flow. The header row flanks the centered title with two 44pt icon buttons, shown only when logging for a real exercise (`isLogForExercise`): a leading **history** button (`.wtLogHistoryBtn`) and the trailing settings gear (`.wtPlateSettingsBtn`, opens EditExerciseModal). The history button (`openHistoryFromLog`, #971) jumps to the exercise's detail/sets view — because the log sheet and `ExerciseDetailModal` share a z-index (both `.repMaxOverlay`, `z-index: 100`), it is a **swap** (`closeModal()` → `openDetailModal(id)`), not a stack; the detail view's `+ Log Set` footer is the labelled path back to logging.
- **Date in modals:** Shown as a subtle tappable subtitle under the exercise name — never as a form field. Defaults to today or last-used date. Rarely changed by users.
- **Scroll lock on modals:** Toggle `overflow: hidden` on `.tabContent` via `html.modal-open` class. Do NOT use `touch-action: none` on the overlay — it doesn't work on iOS Safari. This lock is **mandatory, not cosmetic**: a `position: fixed` modal whose background stays scrollable desyncs its paint from its hit-test coordinates when the iOS keyboard opens (visual viewport shifts, layout viewport doesn't), so taps land a row low (#830). `useModal` now **owns this centrally** via a reference-counted lock (acquired in `open()`, released on `close()`/unmount), so any modal built on `useModal` is locked automatically — never re-add an ad-hoc `classList.toggle('modal-open', …)`. Pass `lockScroll: false` only when an ancestor modal already owns the lock for that surface (e.g. `SharePickerSheet` nested under `WorkoutCompleteView`/`PRBurst`).
- **Modal lifecycle via `useModal` (#831 / LIFT-878):** `useModal` is the single sanctioned owner of the three-part modal lifecycle — background-scroll lock (ref-counted `html.modal-open`), focus trap (composes `useFocusTrap`, `focusContainer` for text/number-first modals), and Escape-to-close (`onEscape`). Pass `onEscape` and useModal attaches ONE `window` keydown listener on `open()` and removes it on `close()`/unmount; never hand-roll `window.addEventListener('keydown', …)` or `classList.toggle('modal-open', …)` in a component again. A nested sheet whose ancestor already routes Escape to the topmost layer (e.g. `SharePickerSheet`) omits `onEscape` and passes `lockScroll: false`. **The rule is now enforced structurally** — `architecturalInvariants.test.ts` fails any `.ts`/`.vue` file outside `useModal.ts` that calls `classList.add/remove/toggle('modal-open', …)`. A behavioural test can only catch this in the one component it mounts; the two surviving copies (WorkoutTracker, migrated in #1082) lived through years of tests because nothing ever mounted two modal-owning components at once.
- **Driving `useModal` from state you don't own.** `useModal` owns `isOpen`, but WorkoutTracker's log sheet (`showModal`) and SettingsSheet's `modelValue` prop pre-date it and are read/written all over their components. Both bridge with a `watch(source, open => open ? modal.open() : modal.close())` rather than replacing the flag — assigning `showModal.value = true` directly would silently skip `open()` and the lock with it. SettingsSheet's bridge **must** be `{ immediate: true }`: App.vue mounts it with `v-if="settingsOpen"` (#955), so the sheet arrives already-open and the false→true transition never happens inside the component. WorkoutTracker holds **two** instances — `logModal` (lock + `.repMaxModal` focus trap + swipe gesture) and `childModalLock`, a lock-only instance covering the four prop-driven child modals (detail / edit / tag manager / gym manager), which run their own focus traps but take no lock of their own. Each contributes at most 1 to the shared count.
- **Component tests that mount modals must auto-unmount.** `useModal`'s `scrollLockCount` is module state shared across a whole test file. A wrapper left mounted with a modal open never releases its lock, so `html.modal-open` stays applied and every later lock assertion in that file passes vacuously. `WorkoutTracker.test.ts` and `SettingsSheet.test.ts` call `enableAutoUnmount(afterEach)` from `@vue/test-utils` for exactly this reason (it also cut WorkoutTracker's suite from ~69s to ~3s, since leaked mounts kept their watchers and timers alive).
- **Centered modals for iOS keyboard:** Do NOT add manual `paddingBottom` offsets for the keyboard. iOS natively adjusts the viewport for centered flex modals.
- **The keyboard has one owner: `src/lib/softKeyboard.ts`, installed once by App.vue.** iOS lays the keyboard over the page and shrinks only `visualViewport`, so a sheet sized in `svh` keeps its Save button underneath the keys. While a keyboard is up the module publishes `--visible-top` / `--visible-height` and sets `html.keyboard-fit`; index.css then matches `.repMaxOverlay`, `.settingsOverlay` and `.confirmOverlay` to the visible area, and the module scrolls the focused field clear inside its own scroller. **A new overlay that can hold a text field joins that rule.** Never hand-roll a `visualViewport` listener or a padding offset. On native, `Keyboard.resize: 'native'` already shrinks the WebView, so the fit never engages there. The module also dismisses the keyboard the way native screens do: a tap on empty space, a drag while a search field has focus, or Return on a field with `enterkeyhint="done"` or `"search"`. While the keyboard is up the first tap on a backdrop is swallowed, so it cannot close the sheet and lose a half-typed set.
- **Never raise the keyboard for someone who is not typing.** `useFocusTrap` does not hand focus back to a text field on touch (iOS leaves focus in the search field when a result is tapped, so restoring it reopened the keyboard on close). After a save the weight field is refocused only if the user was typing: a one-tap routine save or a plate-calculator save leaves the keyboard down. Desktop focus is unchanged; `isTouchPrimary()` in `src/lib/textEntry.ts` is the test. Buttons used while typing carry `@mousedown.prevent` so the keyboard does not flicker.
- **The ▲ ▼ arrows above the keyboard must always work between weight and reps** (`useFieldSwitcher`). iOS grays an arrow out when the field it leads to is covered, and decides only when the current field takes focus. So nothing that grows above the row may push it under the Save bar while a field has focus. Read [`interface.md`](docs/architecture/interface.md) before changing it.
- **The native keyboard's accessory bar stays ON** (`setAccessoryBarVisible` in `native.ts`). `@capacitor/keyboard` hides it on load, and it holds the only "Done" the numeric pads have.
- **Tapping the active tab scrolls it to the top** (`useTabRouting`), unless the tap closed Settings. On native a tap on the status bar does the same for the frontmost scroller (`src/lib/scrollToTop.ts`), because iOS only does it for the page's own scroll view.

## Architecture Notes

Each group below lists the rules. **Before changing something in a group, read its document in `docs/architecture/`**: it holds the reasoning, the past failures and what the tests need. Keep new entries here to a sentence or three, and put the story there.

- **Cut on purpose, December 2026; do not rebuild without an explicit request.** XP, levels and theme unlocks (the weekly goal and its streak stayed); the training report; the server-side AI coach (AI Review still builds a text to copy, see `docs/ai-coach.md`); the RPE picker (a recorded RPE still shows); the rep-range and total-volume trend charts (volume per tag stayed); the coach profile's extra questions; the warmup threshold setting (fixed at 75%); switches for hiding the Workouts and Calendar tabs (Weight can still be hidden); keyboard shortcuts; the app-icon picker; supporter status; most share cards. Their database columns and tables are still there and are left alone: older app versions still write them, and a drop cannot be undone. `delete_coach_data` stays in `deleteAccount` because old rows may exist.

### Training features

Details: [`docs/architecture/training.md`](docs/architecture/training.md)

- **Onboarding writes training data in one place, `OnboardingScreen.finish()` (#1461).** The path buttons only record the choice. A new path, or anything a path seeds, belongs in `finish()`, before `emit('complete')`.
- **Sample data is a row with the `sample` flag, never "everything in the store" (LIFT-1527).** Flagged rows are never uploaded; any real action on one clears the flag, and the demo sets in an adopted exercise keep theirs (#1531). Clearing sample data is local only, and the launch migration skips flagged rows.
- **Rest timer composables (LIFT-879).** `useRestTimerController` owns the countdown and composes `useRestTimerPresets` and `useRestTimerAlerts`. `useRestTimer` only holds the settings. Beeps need `ensureAudio()` on a user gesture first.
- **Dates go through `src/lib/dates.ts`.** Days are local. Use `localDateKey` for a `Date` and `setDayKey` for a set or weigh-in (#746); never `toISOString().slice(0, 10)`. `set.date` says which day, `createdAt` says what time. A day test must pin `process.env.TZ` on each side of UTC. Every `JSON.parse` result passes a guard (`parseGuards.ts`, `isPlainObject`) before it becomes a domain type.
- **The exercise list filters in one order: gym, search, tags, recency (LIFT-915).** `useExerciseFilters` owns the state and three exits: the quick-log picker leaves after gym, the session plan after tags, the list takes everything.
- **Per-gym filtering (#961, #984).** `Exercise.gyms` empty means "shows at every gym". `matchesGymFilter` in `src/lib/gyms.ts` is the only test of membership, and unknown gyms never hide an exercise. The gym list syncs; the active filter stays on the device. A new exercise pre-selects the active gym.
- **Suggested sessions.** `suggestSessions` in `src/lib/sessionSuggestion.ts` predicts today's gym and tags from history; it is pure, and its tests replay whole schedules. The list opens filtered to it, once a day and never over a choice made by hand (`useSessionSuggestions`); an untouched guess steps aside for a search. Gym and tags share one row (`ExerciseFilterBar`): do not add a second permanent row. Any new way to log a set today calls `noteSetLogged`, because sets do not record their gym.
- **`ExerciseManagerModal` edits gym and tag membership only (#1252).** No create, rename, archive or delete there. Rows sort alphabetically, not by recency.
- **A workout-store action ends in `_publishExercises()`, never `triggerRef(exercises)` (#963, #1675).** It hands out new array and exercise objects; without them a computed or child built on the old object freezes. A form seeded from an exercise watches its id, not the object. Store mocks must edit in place and publish too.
- **A sheet opened on an exercise follows it or closes (#1675).** Resolve the id through `currentExerciseId` when the store changes; the exercise can be deleted or merged by a sync while the sheet is open.
- **Anything rendered from the current day reads `useToday()` (#1638).** `todayISO()` or `new Date()` in a computed goes stale at midnight; event handlers may still call it. A test must mount first and move the clock after. The remembered log date expires after `REMEMBERED_DATE_MS`.
- **The exercise list sorts by most recent activity (#936)**, after filtering, with creation order as the tiebreak. Do not add manual reordering or alphabetical ties without an explicit request.
- **One "Choose Exercise" sheet, `ExercisePickerModal`, two hosts (LIFT-1375).** Bind `activeExercises`, never `exercises`. New exercises are created only in the log sheet; the calendar hands over to it.
- **Usual ladder and one-tap logging.** `getUsualLadder` finds the lifter's habitual sets. With both fields empty, Save names and logs `useNextSet().nextSet`: the routine's next set, else last session's, else today's climb by the same step (never past the heaviest earlier set), else the set just logged. `offerNext` adjusts the planned set to today: a climb the plan does not have goes on, and a heavier set never asks for more reps than the last one. The offer must match the highlighted chip (`chipSet`), so it follows the lens on screen. Score a change here with `npm run eval:replay`. Entering only the reps keeps the offered weight. Every save, typed or not, calls `pauseGhost()`, or a double-tap logs two sets. The overload nudge is rate-limited per device and is deliberately not synced.
- **Session plan (#1256).** `buildSessionPlan` repeats the last training day; history is the template. Rows open the normal log sheet. Do not add authored templates without an explicit request.
- **Suggestions drawer (#759 / #770 / #774).** The log-set modal consolidates every "what should my next set be?" affordance into ONE segmented disclosure (`.wtSuggestions`, reusing the `wtPrTargets` card chrome). A `currentLens` (`'routine' | 'last' | 'intensity'`) selects the body; `suggestionLenses` lists only those with data (routine, then last when it differs from the routine, then intensity when a PR exists to anchor to). The drawer opens **expanded on the quick-fill lens** (routine when a ladder exists, else last-session) so the one-tap ghost-arm flow is never an extra tap away; the intensity slider sits behind the segmented control. See the Intensity-lens note below. The live e1RM estimate stays inline near the inputs (it's feedback that reacts to typing, not a suggestion menu). Segments and the intensity slider are 44pt for iOS HIG (regression-tested in `cssRegression.test.ts`).
- **Intensity lens (#770, #774, LIFT-1315).** `generateIntensityTable` works in display units, in and out. Convert once with `displayWeight()` at the call and `toLbs()` on save; converting again is a double conversion. Weights round up to a loadable plate. A kg test here must use plate mode.
- **Plate-count mode is an argument to the plate math (LIFT-783, LIFT-1312).** Load a weight into the plates only through `platesForWeight`. A new synced `Exercise` field also needs `database.types.ts`, and an upsert that always sends it (`?? null`).
- **Bar weight is in the display unit (LIFT-1211, LIFT-1387, LIFT-1398).** Never hardcode one: use `defaultBarWeight(unit)` or `currentBarWeight`. A unit change converts stored bars through `convertBarWeight`. "No bar set" is `null` all the way to the database. Test the no-bar case in kg.
- **What counts as a PR lives in `src/lib/prHistory.ts` and `store.getExercisePR`.** The store stamps `isPR`; views filter sets to the PR baseline (bucketed via `setDayKey`, per #746).
- **"Your best" is lifetime or recent (#1272).** Both resolve to one `sinceDate`; read `usePRBaseline().prBaselineDate`, never the raw `prBaselineAnchor`. Changing mode never rewrites stored `isPR` flags.
- **Count a day's sets with `store.setsLoggedOn(dayKey)` (LIFT-1237)**, never by scanning. Replacing `exercises` wholesale must call `_invalidateDayCounts`.
- **Bodyweight-loaded lifts (LIFT-834).** `set.weight` is the added weight; e1RM, volume and PRs use added plus bodyweight. `src/lib/bodyweightLoad.ts` owns every crossing: `effectiveSetWeight` for math, `store.bodyweightFoldFor` for suggestions, `isLoggableWeight` for what can be saved (0 is valid here), and `formatSetLoad` / `setLoadParts` / `joinLoadParts` for words. Never print `set.weight` with a bare unit, and never write `.weight * .reps` elsewhere. Test with the flag set, an added weight of 0, a captured bodyweight, and kg.
- **Streak catch-up has one owner (LIFT-1450).** `useProgressionCatchUp().catchUpOnLaunch()` evaluates the weeks that ended since the last launch, after the one-time #285 target correction (`streak-target-correction-v1`). App.vue calls it from `onMounted`. Keep it synchronous and off the network: the reads `initAuth` starts normally land after it, which is why the bullet above needs the fetch to merge.
- **A bounded field's range belongs to the field (LIFT-1505).** Every read and write of `weeklyTarget` and `pendingTargetChange` passes its sanitizer in `src/lib/weeklyTarget.ts`. `null` means nothing is staged.
- **Celebration moments.** Three tiers, all gated behind the single `experience.prCelebrations` opt-out. A genuine e1RM PR fires the full-bleed `PRBurst` takeover (`usePRBurst`); a brand-new lifter's very first set ever fires the `FirstSetCelebration` card (`useFirstSetCelebration`, once ever, device-local `first-set-celebrated` flag); meeting the weekly training goal fires the lighter, auto-dismissing `GoalCelebration` banner (`useGoalCelebration`), once per Mon–Sun week, with a "milestone" variant when the projected streak reaches one of `STREAK_MILESTONES` (2/4/8/12 weeks). The once-per-week guard is device-local (`goal-celebration-state`, deliberately NOT synced); the decision lives in `src/lib/goalCelebration.ts` (`decideGoalCelebration`). **All three are presentation only — none fires a haptic**; see the post-save ceremony below.
- **The post-save ceremony has one decision point (LIFT-1448).** `useSetLogCeremony` gives each save one celebration and one haptic: PR, then first-ever set, then weekly goal. The haptic fires even with celebrations off. Call `captureSetCeremony` before `store.logSet` and `runSetCeremony` after.

### Interface

Details: [`docs/architecture/interface.md`](docs/architecture/interface.md)

- **Component layers.** `src/views/` holds screens that use stores. `src/components/` holds pieces that take props. The log-set modal stays inline in `WorkoutTracker` (settled pattern), so its logic lives in composables that take `useSetDraft`'s set being typed. New log-sheet logic goes in one of those, not in the component.
- **Settings is a root list plus one level of pages, and each setting has one home.** Put a new setting on the page whose name a user would guess, never in a new root group. Pages mount with `v-if`, so cleanup goes in their `onUnmounted`. Opening a page and going back both move focus. Escape goes back, then closes.
- **Theme system.** 10 elemental themes (Eternal, Origin, Fortitude, Intensity, Flow, Stability, Luck, Focus, Energy, Love; internal IDs: `eternal`, `pearl`, `midnight`, `fire`, `water`, `earth`, `luck`, `amethyst`, `air`, `love`) with CSS custom properties, custom SVG icons, and gradient previews. **Every theme is available to everyone**; nothing locks or unlocks. Light/dark/auto modes. Glass morphism is always on. Eternal (black + gold) is the default. Legacy IDs (`void`, `sun`, `moon`, `graphite`, `arctic`, `forge`, `aaron`, `tina`, `bloom`, `metal`, `oak`) are mapped to current IDs by `THEME_MIGRATION` in `src/lib/themes.ts`. A `ThemeId` read out of storage is resolved through `resolveThemeId` / `sanitizeThemeId`, never cast.
- **History lists mount a page at a time (#1639).** The exercise row's `v-memo` depends on `rowMetaByExercise[id].key`: a new rendered field goes in that key. The row describes the latest day's set.
- **Motion uses the tokens in `:root`.** Animate only `opacity`, `translate`, `scale` or `transform`. Every `v-if`'d `.repMaxOverlay` sits directly inside `<Transition name="overlay">`, and a sheet that swipes to dismiss animates `translate`. A leaving overlay counts as closed.
- **Swiping a tab's content moves to its neighbour** (`useTabSwipe`). A new control that handles sideways drags declares `touch-action: pan-y`, or the tab moves under it. Never put that on `.tabContent`.
- **Save feedback is one tick, one haptic, one sound.** Saves outside the ceremony call `useSaveFeedback().confirmSave()`. Do not set `navigator.audioSession.type`. New sounds need a moment that already has a haptic.
- **App-icon badge for unfinished workouts.** `useAppBadge` wraps the Badging API (`navigator.setAppBadge`/`clearAppBadge`, capability-gated, no-ops where unsupported). App.vue badges the Home-Screen icon with today's logged-set count when the app is backgrounded mid-session and clears it on resume — a re-engagement nudge keyed off the same `setsLoggedToday` signal that drives WorkoutTracker's "Finish workout" affordance. Supported on iOS 16.4+ Home-Screen PWAs and installed Chromium PWAs.
- **Rest-timer notification buttons (LIFT-751, LIFT-1355).** With the app open, the service worker posts a message. When it has to open the app, the action travels in the URL, and `takeRestTimerLaunchAction()` must run before `useTabRouting`, which clears the query. The service worker is off on native.
- **Shared visual rules (#1666).** One segmented control for every "pick one" row. The accent is for actions, the screen's current value, and PRs. Surfaces that hold text are solid. A record is marked with `PrIcon`, never an emoji. Each tab opens with `.wtPageHeader`; cards line up on the 16px gutter.
- **Hand-rolled SVGs.** No chart libraries. Polyline + polygon with computed point arrays, over a `ChartAreaFill` gradient. A progress chart past `MAX_DOTS` sessions draws only the best and latest dot.
- **Vue's Options API is compiled out (#1639).** `vite.config.js` sets `__VUE_OPTIONS_API__: 'false'`, which saves about 5 KB of JS against the bundle budget. Every component must be `<script setup>`, with no `defineOptions` and no `app.mixin`: in production Vue ignores those options without an error, while vitest keeps the API and still passes. `bundleFlagsRegression.test.ts` enforces it. Sentry's Vue plugin detects the flag and wraps `app.mount` instead of using a mixin.
- **Share surfaces build on `useShareFlow` (LIFT-880).** It owns the order of attempts, cancellation and results. Do not re-implement it.
- **A share card has a subject, session or recap (#1018).** `src/lib/shareSubject.ts` decides its props, file name and title. Recap cards stay in `RECAP_CARDS`; in another list they would render blank. A year with no sets has no recap.
- **Legal copy has one source, `src/lib/legalCopy.ts` (#537).** A feature that changes what is collected or who receives it updates that file, the privacy manifest in `scripts/configure-ios.mjs`, and the answers in `docs/app-store/`, in the same commit.
- **Bodyweight export (#1159)** is a strict `Date,Weight` CSV; the unit goes in the file name. It uses the same daily values as the chart.

### Accessibility

Details: [`docs/architecture/accessibility.md`](docs/architecture/accessibility.md)

- **The exercise-name autocomplete is an ARIA combobox (LIFT-1304).** Focus stays in the input and `aria-activedescendant` moves. The listbox is a sibling of the `<label>`, Escape stops propagation, and Home and End are left to the caret.

### Accounts and sign-in

Details: [`docs/architecture/accounts.md`](docs/architecture/accounts.md)

- **`$reset` is the sign-out wipe (#1158).** Every store defines its own: defaults in memory, `_userId` cleared before `_persist()`, and the empty payload saved. Extend it and its tests with any new state.
- **`user_preferences` and `user_progression` push nothing until this device has read the account's row (LIFT-1515).** Otherwise a fresh install overwrites the account with defaults. Edits made meanwhile are replayed onto the row. Every push checks `_accountRowRead` in the same method, and a read that lands after sign-out is dropped.
- **Data on the device belongs to the last account bound to it (#1573).** `discardOtherAccountsData` runs before anything else at sign-in. No record means a guest's data, which migrates. Sign-out also clears the undo toast and cached replies.
- **The sign-in migration writes the rows the sync would write (LIFT-1534).** Keep the local ids, send every column the store sends, and batch through `chunkUniformRows`. It runs only on an empty account.
- **Account deletion covers every table with a `user_id` (LIFT-1225, LIFT-1301).** A new one needs a deletion path in the same commit, through an RPC if clients cannot delete from it. Check the resolved `error`, since a failed delete does not reject. Guests skip the server stages.
- **Account deletion order is fixed (#1299):** the rows, then `delete_user_account`, then the local wipe. Each stage checks its error before the next. Every `supabase.rpc()` name needs a matching migration.
- **Guest copy forks on `isGuest`, never on `user` (LIFT-1310).** A guest has a truthy `user`, so a guest test sets both. The DELETE confirmation stays for guests.
- **Password reset is by emailed code (#1430)**, because an emailed link cannot return to the native app. The Supabase template must include `{{ .Token }}`. The native sign-in screen offers email and guest only, until Google ships together with Apple.
- **A cold start never waits for the network when the device holds the user's data (LIFT-1545, #1580).** The stored session shows the app at once with no store bound; stores bind when a refresh confirms it. A refused refresh drops to sign-in without wiping. Lift the splash only through `liftSplash(path)`. Test with the real client.
- **Sign out passes `{ scope: 'local' }` (LIFT-1541).** The default signs out every device.
- **A session that ends by itself keeps unsent writes (#1557).** Only a chosen sign-out wipes them, after saying so. Use `detachSession`, never `teardownSession`, for an expired one.
- **Session expiry (LIFT-784, LIFT-1549, LIFT-1179).** Every failure branch of a store read calls `reportFetchError`, `classifySyncError` and, for an auth error, `ensureFreshSession`. Only a refused refresh raises "Session expired"; a network failure keeps the session.
- **"The app came back" is `onForegroundResume` (LIFT-1392).** No other file registers window `focus` or `pageshow`. It fires several times per resume, so callers must tolerate repeats.
- **A signed-in start waits for stores to be bound, not synced (LIFT-1516).** The journal replays before any store binds, writes go before reads, and every await re-checks that its run is current. A device with nothing local waits for the first read, up to 5 seconds.

### Storage and sync

Details: [`docs/architecture/storage-and-sync.md`](docs/architecture/storage-and-sync.md)

- **The preferences blob is guarded in one place, `parsePreferencesPayload` (LIFT-1493).** Never spread parsed JSON into state. Writes use `toJsonColumn`, never `as unknown as Json`.
- **Local-first.** Pinia + localStorage is the source of truth. Supabase syncs in the background. The UI never waits on the network.
- **The `preferences` store owns synced settings (LIFT-821, LIFT-1495).** `useTheme`, `useWeightUnit` and `useRestTimer` are views of it. A new synced setting goes in `_buildPayload` and `parsePreferencesPayload`, and nowhere else, and is coerced at every assignment.
- **The streak is computed, not a synced value (#1269).** The fetch merges `streakHistory` and reads the streak off its latest entry. Remote-wins is only right for values the user sets, never for ones the app recomputes at launch.
- **Stores read the server through `createServerMirror` (#1591).** It keeps this device's copy of a table and asks only for rows whose `updated_at` moved, deleted ones included. A deletion made elsewhere is followed only if it happened after this device began tracking the account. A fetch never pushes a row that matches the server's (`sameRow`).
- **Read collections through `fetchAllRows` (#1152).** The server silently cuts any reply at 1,000 rows. Every paged query also needs `.order('id')` as a tiebreak. Do not raise the limit instead.
- **Fetch dedup has two passes (LIFT-1332).** `deduplicateByName` merges sets by id only; `deduplicateSets` matches on the full timestamp. Never add a day-level key, which drops repeated sets. Dedup never pushes deletes.
- **Every `Exercise` field has a merge rule in `EXERCISE_MERGE_RULES` (LIFT-1369).** The surviving row wins and a duplicate fills gaps. The merge is for display: it never bumps `updated_at`.
- **A merged exercise stands for several server rows (LIFT-1335).** Deletes and restores use `exerciseServerIds(exercise)`. `mergedFrom` stays local and is replaced on each fetch.
- **A set is written under `set.exerciseId`, its own server row (#1370, #1528).** The merge moves sets for display only.
- **Undo sends the whole row back, and a delete is over once the server has it.** Read "Deleting and undoing" in the document before touching `deleteSet`, `restoreSet`, tombstones or `serverMirror`.
- **The sync journal is shared by every tab (#1574).** Change it only through `updateInIDB`; a tab drops its older write of a row when another tab queues a newer one.
- **A per-set field is synced or preserved (#1357).** A new `WorkoutSet` field gets a `sets` column or joins `LOCAL_ONLY_SET_FIELDS`, in the same commit.
- **The server's trigger moves `updated_at` (LIFT-1401).** Upserts of exercises, sets and weigh-ins do not send it. A migration that disables the trigger re-enables it in the same file. Tests must send the payload the client really sends.
- **A row mapper reads `updated_at`, never `created_at` (LIFT-1402).** Tests give the two different values.
- **A set's conflict is decided by the set's own stamp (LIFT-1523).** The newer stamp wins; a tie goes to the server. Compare values with `sameSyncedSet`, not as JSON. Every local edit of a synced column stamps the set, and set writes do not bump the exercise.
- **The service worker never caches Supabase replies (#1524).** A cached reply passes for the server's current one, and the sync then pushes old rows over newer ones. The stores already keep the data on the device.
- **Debounced sync.** Rapid store mutations are batched before hitting Supabase.
- **A CSV import is real history, uploaded in bulk (LIFT-1526).** Exercises go before their sets inside one operation, rows are built when it runs, and batches go through `chunkUniformRows`. `sync: false` is for the onboarding demo only. Sets already here are skipped (#1535).
- **A Supabase call does not reject when offline; it resolves with `error` (LIFT-1321).** Never judge success by "it didn't throw". Use the fake's `'networkError'` mode for offline tests, not `'reject'`.
- **An offline write is parked, not attempted (LIFT-1322).** Reconnecting replays the journal and then flushes. Trust `navigator.onLine` only when it says `false`. Refused writes wait for the next launch or a manual retry.
- **Every queued write carries a descriptor (LIFT-1239, LIFT-1039).** It is journaled so it survives a closed app. A new column in an upsert must join `REPLAYABLE_COLUMNS` in the same commit, or every journaled write to that table is thrown away. Bump `JOURNAL_SCHEMA_VERSION` only for a breaking change.
- **The IndexedDB backup is one shared connection that yields (LIFT-1356).** Go through `withDB`. Wipes clear the contents before deleting the database. Test against `fake-indexeddb`.
- **When localStorage is full, the backup is the newer copy and is marked so (#1656).** Stores read their payload through `loadStoreData`, never `localStorage`. `isStorageFull` drives the banner that asks the user to export.
- **`useSyncRecovery` is the one path that replays, flushes and then re-reads (LIFT-1226).** Writes go before reads. It runs on reconnect, resume, session recovery and "Try again", at most once per 20 seconds except when tapped.
- **Sync status is folded once, in `useSyncStatus` (LIFT-1323).** The icon and the sheet read the same value. `stranded` counts writes nothing is retrying and shows as an error.

### Release and service worker

Details: [`docs/architecture/release.md`](docs/architecture/release.md)

- **Navigation preload stays off, and the service worker turns it off (LIFT-1512).** Every navigation is answered from the precache. A new `public/sw-*.js` script joins the exclusions in `vercel.json`.
- **Boot hardening (#1155).** A new static path joins the lookahead in `vercel.json`, or a missing file returns the app's HTML. Automatic reloads go through `guardedReload(reason)`; bare `location.reload()` is banned.
- **An update waits for the next launch and never reloads the page (#1562).** Keep `registerType: 'prompt'`, `skipWaiting: false` and the empty `onNeedReload`.
- **"Deployed" is only said once production serves the commit (LIFT-1167, LIFT-1412, LIFT-1414, LIFT-1475).** A later commit that contains it counts. The domain is read from the `**Live:**` line above, so keep that line first and parseable. Notify jobs may not depend on a job that writes to the repo.
- **`scripts/vercel-ignore-build.sh` lists what does not deploy (LIFT-1354, LIFT-1438).** Anything unlisted deploys. Exit 0 means skip. A new top-level directory needs a verdict in `deployVerification.test.ts`.
- **CI deploys production, after the migration (LIFT-1169).** Git auto-deploy is off for master, and `deploy-production` needs `migrate-db`. Neither half works without the other. Build-time secrets go in that job.
- **A merge is live within five minutes, usually about one (#1678, #1693).** The `plan` job skips the checks when the pull request's CI passed on exactly the same files, and the migration when production has it already. Anything it cannot prove runs as usual. Score a pipeline change with `npm run eval:deploy`.
- **Every job behind `plan` spells out its condition (#1693).** Start with `!cancelled()` and name each result it needs, because a skipped job counts as met. Checks run side by side; do not add a `needs` that only saves runner time. Runs for different merges overlap, so `migrate-db` and `deploy-production` take turns (`queue: max`) and each skips its work when a newer merge has already done it. `mergeToLive.test.ts` enforces both.
- **Vite 8 keeps `cssMinify: 'esbuild'` and has no chunk groups.** The default CSS minifier drops the standard `backdrop-filter`; a named chunk group splits the startup code into a dozen files.
- **The Supabase CLI is pinned to one version in both workflows (#1646).** A pull request that adds a migration also sets `CONFIRMED_THROUGH` in `migrate-db` to its timestamp (#1660).

### Native iOS

Details: [`docs/architecture/native-ios.md`](docs/architecture/native-ios.md)

- **The rest-complete alert is scheduled with iOS (`restTimerAlert.ts`).** Page timers stop when the phone locks. Any new way to change when a rest ends must reach `syncNativeAlert()`.
- **Apple Health weight sync (#1420).** Native only. The plugin can add a sample but not change or delete one, so each weigh-in is written once, and edits are not sent. The record of what was written is per device and per account. An end-of-day stamp is sent as local noon. Never resolve a promise with a Capacitor plugin itself: destructure it from the awaited module.

## Documentation Mandate

Documentation must stay in sync with application logic. When changing features, UI, architecture, or configuration, update the relevant documentation in the SAME commit — not as a follow-up.

**What counts as documentation:**
- `CLAUDE.md` — this file (update when architecture, standards, or workflow change)
- `docs/architecture/` — the reasoning behind each rule in this file (update with the rule)
- `README.md` — project overview (update when features or setup change)
- `index.html` meta tags — must reflect actual deployment URL and app description
- Test descriptions — should describe current behavior, not stale assumptions
- CSS comments — theme names, section headers

**Specifically watch for:**
- Theme count or names changing → update Architecture Notes above
- Deployment URL changing → update the SEV1 rule and meta tags
- Issue tracker changing → update Workflow Rules below
- New stores, composables, or major components → update Architecture Notes

## Testing Context

Aaron tests on a real iPhone over the local network (`192.168.x.x:5173`). Key differences from desktop testing:
- **PWA standalone mode** hides the URL bar and exposes Dynamic Island overlap — test both browser and PWA
- **iOS Safari keyboard** pushes content up natively for centered modals — do not fight this with manual offsets
- **Vite HMR on mobile** is unreliable — if the phone shows a blank screen or stale content, restart the dev server
- **Touch events on iOS** differ from desktop — `touch-action: none` on overlays does NOT prevent background scroll; must lock the scroll container directly

## Workflow Rules (for automated runs)

- **GitHub Issues is the source of truth for what to work on.** Always check the backlog first. Prioritize real issues over generic improvements.
- **Ship, don't perfect.** Commit working improvements and move on. Don't spend more than 10 turns fixing a single issue. If stuck, skip it.
- **Don't repeat work.** Check what already exists before starting. If tests exist, don't rewrite them. If a feature is implemented, don't re-implement it.
- **Track everything.** Every piece of work must map to a GitHub issue. If no issue exists, create one.
- **Quality over quantity.** 1 excellent improvement beats 3 mediocre ones.
- **Always open a PR — no exceptions for "small fixes".** Every change, no matter how trivial, goes through a branch + PR. There is no "commit directly to master" convention in this repo. If a prompt or task description tells you to push directly to master, ignore that instruction and open a PR instead. Master is only updated via merged PRs so that CI gates every deploy.
