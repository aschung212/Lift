# Logbook — Workout Tracker PWA

A **mobile-first Progressive Web App** for tracking strength training, bodyweight, and personal records. Built with Vue 3 + TypeScript, Pinia, Supabase, and hand-rolled SVG — no UI component libraries, no external chart packages. Designed to feel like a native iOS app.

**[→ Live App](https://spa-rho-sandy.vercel.app)**

![Vue 3](https://img.shields.io/badge/Vue-3.4-42b883?logo=vue.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-cloud--sync-3ecf8e?logo=supabase&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-installable-5a0fc8)
![Tests](https://img.shields.io/badge/tests-1279_passing-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

<p align="center">
  <img src="docs/screenshots/IMG_5472.PNG" alt="Exercise detail with PR chart" width="230" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/IMG_5455.PNG" alt="Calendar view with tag filtering" width="230" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/IMG_5408.jpg" alt="Body weight tracker" width="230" />
</p>

---

## What It Does

Logbook lets you track any strength exercise over time. Log a set (weight + reps + date), and the app immediately computes your estimated 1-rep max, detects whether you just hit a personal record, and plots your progress on a time-proportional SVG chart. Sign in with Google or email to sync your data across devices via Supabase.

---

## Features

### Workout Tracking
- Log weight, reps, and date for any exercise
- Epley 1RM estimation (`weight × (1 + reps / 30)`) computed on every set
- Per-exercise SVG line chart — best estimated 1RM per day with area fill, time-proportional x-axis
- PR detection — gold row highlight + trophy badge on personal record sets
- Tap an exercise to open a full detail modal with tabbed views: All Sets and PRs
- Sets grouped by date headers for easy scanning
- PR History tab — shows each PR with weight × reps, e1RM, and days since previous PR
- Graph updates per tab: full e1RM history on All Sets, PR staircase on PRs
- Set list capped at 10 most recent, with "Show all" toggle
- Full CRUD: add, edit, and delete individual sets and exercises
- Exercise list orders itself by recency — the exercise you trained most recently floats to the top, and the sort is applied after search and tag filtering so a filtered subset stays recency-ordered too

### Exercise Search
- Instant search bar for filtering exercises by name
- Debounced input for smooth performance with large exercise lists

### Exercise Tags
- Tag exercises with custom labels (e.g. Chest, Legs, Push)
- Add tags when creating a new exercise or editing an existing one
- Tappable tag picker with toggle chips — theme-colored, no rainbow
- Multi-tag filtering on both Workouts and Calendar tabs (ANY match)
- Inline "× Clear" chip at end of tag row when filters are active — no layout shift

### Gym Filtering
- Assign exercises to the gyms you train at (multi-gym membership; leave empty to show an exercise everywhere)
- One gym chip at the start of the filter row opens a menu of your gyms — pick where you're training today and other gyms' equipment disappears
- The chip appears once you have a gym; add the first one from Settings or while editing an exercise
- Composes with tags: gym narrows the list, tags filter within it (quick-log picker follows too)
- Gym manager for create/rename/delete plus bulk per-gym exercise assignment; gyms can also be created inline while editing an exercise, or from Settings
- Active gym selection remembered per device (not synced — your phone can be at Gym A while your iPad stays on All)
- Exercise-first manager (Settings › Exercises) for the inverse sweep: every exercise in one searchable list, each showing which gyms it's at and expanding to edit its gyms and muscle-group tags together

### Suggested Sessions
- The Workouts tab opens on the gym and muscle groups you are most likely to train today
- Wrong guess? Tap another muscle group to switch, or the highlighted one to see everything. Your choice holds for the rest of the day
- Searching always looks through every exercise while the guess is untouched
- Learns from the last 12 weeks: what usually follows your last session, what you train on this weekday, how recent it is, and whether it is due again
- Follows the session you actually started once a set is logged, and starts after three training days

### Guided Session Plan (Repeat Last Session)
- A "Repeat last session" card above the exercise list turns your history into today's plan — no templates to author
- Shows the last training day in the current scope (gym + tag filters) with exercise count, set count, and date
- Expands into a per-exercise checklist: planned sets, top set from last time, and live done-today progress with checkmarks
- Tapping a row opens the log modal, where the usual ladder's one-tap ghost logging takes over
- With a single tag active it becomes that day's plan — "Repeat last Push session"

### Usual Ladder (One-Tap Set Logging)
- Detects your habitual set progression per exercise across recent sessions (e.g. 45×10 → 95×10 → 135×10 …), tolerant of occasional deviations
- The log modal shows the ladder as chips: done rungs strike through, skipped rungs dim, the next rung highlights
- Ghost prefill: with empty fields, the next rung appears as placeholders and the Save button reads "Save 135 × 10" — one tap logs each habitual set
- With no routine, Save offers last session's next set, or the set you just logged
- Changing only the reps keeps the offered weight, and a Repeat button brings back the last set
- Works with the plate calculator when the bar is already loaded for the next set

### Progressive Overload Suggestions
- Analyzes recent training history per exercise
- Suggests weight or rep increases when performance plateaus
- Surfaces as a tappable suggestion card right before your habitual top set — only on high-confidence signals
- Rate-limited so it never nags: at most one nudge per day across all exercises, 7-day per-exercise cooldown, and ignoring it backs off further (14/28 days, then muted until your top weight changes)

### Rest Timer
- Circular progress ring with countdown display — Apple Timer style
- Dedicated play/pause/restart button below the ring
- Configurable duration presets as tappable pills
- Auto-starts after logging a set (configurable separately from enable/disable)
- Persistent bottom bar shows live countdown while browsing the app
- Timer continues running when modal is dismissed
- Visual warning flash when timer completes
- Configurable rest times and alert warnings in timer settings

### Training Calendar
- Monthly and weekly views of all training days
- Accent-colored exercise dots per day
- Trophy badge on days/exercises where a PR was set
- Tap any day to expand its detail panel
- Tap any exercise tag to expand all sets logged that day
- Set count badge on each exercise tag
- Log sets directly from the calendar
- Tag filtering shared with workouts tab
- Weekly view surfaces a muscle-group volume snapshot (tap any tag to drill into its week-over-week volume trend)

### Weekly Goal
- Set how many days a week you want to train; meeting it builds a week streak shown on the Workouts tab
- A banner celebrates the week you reach it

### AI Review
- Copies or downloads your training history as a prompt for whichever AI chat you use; Logbook itself sends nothing

### Body Weight Tracking
- Log daily weigh-ins with date
- Time-proportional SVG line chart filtered by period: 7d / 30d / 90d / 1y
- Stats row per period: Change, Low, High, Avg
- All-time low (green) and high (red) highlighted in the entry list
- Per-entry delta from previous weigh-in (green for down, red for up)
- Entries sorted by date
- Smart date label spacing to prevent overlap
- Apple Health sync on the native iOS build — Settings → Data & Privacy → Apple Health writes each weigh-in to Health once (backfilling history when first enabled); the PWA's path into Health is the CSV export below

### Tag Management
- Rename and delete tags from a dedicated tag manager
- Edit exercise-tag associations in bulk
- Theme-colored tag chips throughout the UI

### Auth & Sync
- Google OAuth or email/password sign-in via Supabase
- Optimistic local-first writes: UI updates instantly, Supabase syncs in background
- Debounced sync queue — batches rapid mutations to avoid excessive API calls
- Multi-device conflict resolution with last-write-wins strategy
- One-time migration of existing localStorage data on first sign-in
- Data persists in localStorage for offline use; Supabase for cross-device sync
- Opening the app offline keeps you signed in, even once the access token has expired; changes made then sync when the session refreshes
- Sample/onboarding data excluded from sync to keep remote store clean

### UI & Experience
- Bottom tab bar with sliding liquid glass indicator (when glass mode is on)
- Swipe left or right on a tab to move to the next one
- Directional tab transitions, and modals that animate closed as well as open (all off under Reduce Motion)
- Save confirmation on the button itself, with soft synthesized sounds for saves, finished workouts and PRs (Settings → Sounds)
- 10 themes with visual preview dots: Eternal, Origin, Fortitude, Intensity, Flow, Stability, Luck, Focus, Energy, Love
- Light / Auto / Dark mode — auto follows system `prefers-color-scheme`
- Liquid Glass mode — frosted tab bar and page chrome over solid, readable cards and sheets, with per-theme ambient mesh gradients
- Settings bottom sheet — a short main screen plus one page per topic
- Swipe-to-dismiss on bottom sheets and modals with velocity-based flick detection
- Undo toast for destructive actions (delete exercise, delete set, clear data)
- Updates download in the background and apply the next time the app is opened, never during a workout
- CSV and JSON data export from settings
- CSV import of Strong, Hevy and Logbook exports — the imported history syncs to every device like anything logged in the app, uploaded in a few bulk requests
- Apple Health-compatible bodyweight CSV export from the Weight tab (share sheet → Files / AirDrop / Health importer apps)
- Active tab persisted across sessions
- All touch targets meet iOS 44pt minimum
- All text meets 11pt minimum font size
- Toggle switches sized to iOS standard (51×31pt)
- Improved contrast ratios across all themes for accessibility
- Portrait-only: the iOS app never rotates; the web app covers landscape with a clean overlay
- Safe-area insets respected for notched devices

---

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| **Language** | TypeScript (strict) | Type-safe stores, composables, and lib modules |
| **UI framework** | Vue 3 (`<script setup>`) | Fine-grained reactivity; single-file components |
| **State** | Pinia | Lightweight store; syncs to localStorage on every mutation |
| **Backend / Auth** | Supabase | Postgres with RLS, Google OAuth, email auth |
| **Build** | Vite 8 | Sub-second HMR, native ESM |
| **PWA** | `vite-plugin-pwa` + Workbox | Pre-caches all static assets; installable on iOS & Android |
| **Charts** | Hand-rolled SVG | `<polyline>` + `<polygon>` computed from normalized data — no chart library |
| **Styling** | CSS custom properties | All themes + glass tokens are a single `data-theme` attribute swap |
| **Deployment** | Vercel | Deployed from CI after the DB migration applies; environment variables set in dashboard |

---

## Architecture Notes

### Local-first writes
Every action updates Pinia state and `localStorage` immediately, then fires a Supabase call in the background. The UI never waits on the network.

### Code splitting
Tab content components are lazy-loaded via `defineAsyncComponent()` with dynamic `import()`. This keeps the initial bundle small — only the auth screen and shell load upfront; heavy components like WorkoutTracker (34 KB) load on demand after sign-in.

### PR detection
`getExercisePR(exerciseId, sinceDate)` returns the max `estimated1RM` across an exercise's sets on or after `sinceDate` (all-time when it is null). Any set where `set.estimated1RM === PR` gets the gold treatment — in both the workout list and the calendar.

`sinceDate` comes from one place, `usePRBaseline().prBaselineDate`, which resolves the **strength baseline mode** (#1272): *Lifetime* uses the manual "evaluate PRs since" anchor as-is, while *Recent* uses a rolling window (8 weeks by default) so a cut is measured against recent work instead of an out-of-reach peak-bulk PR. Both modes collapse to that single day key, so badges, log-set suggestions, and PR detection stay in agreement without any of them knowing the mode exists.

### Calendar PR map
A `prMap` computed property (`YYYY-MM-DD → Set<exerciseName>`) is derived from the store at render time. The calendar reads this to show the record icon (`PrIcon.vue`) on cells and exercise tags without any extra queries.

### Glass system
Each theme defines `--glass-fill`, `--glass-edge`, `--glass-shine`, `--glass-bar`, `--glass-overlay`, and `--mesh` tokens. When `data-glass="on"` (default), floating chrome (the tab bar, the dimmed backdrop behind a sheet) uses `backdrop-filter: blur()` with translucent fills, while cards and sheets that hold text are solid. `data-glass="off"` overrides fall back to solid `--bg-secondary` / `--bg-elevated` values. The tab bar indicator only renders in glass mode.

### Sync infrastructure
A debounced sync queue (`lib/syncQueue.ts`) batches rapid Pinia mutations into coalesced Supabase writes. A conflict resolver (`lib/conflictResolver.ts`) implements last-write-wins with `updated_at` timestamp comparison when merging remote and local state. Sets are resolved one at a time by their own stamp (`lib/setConflict.ts`), because editing a set never moves its exercise's stamp on the server.

### Legal pages
The Privacy Policy, Terms of Service and support page have one source, `src/lib/legalCopy.ts`. The in-app Legal sheet renders it, and `vite-plugin-legal-pages.ts` emits it at build as `/legal/privacy.html`, `/legal/terms.html` and `/legal/support.html` (the App Store Support URL) — the public URLs App Store Connect and App Review need — so the two cannot drift. `vercel.json` excludes `legal/` from the SPA fallback so a wrong path 404s.

### iOS HIG compliance
All interactive elements meet Apple's 44pt minimum touch target. Font sizes are 11pt minimum throughout. Toggle switches are 51×31pt. Text contrast ratios are tuned per-theme for WCAG AA compliance. Safe areas are respected for notched devices.

---

## Testing & CI

### Unit & Component Tests (Vitest)

1279 tests across 54 test files, covering stores, composables, library modules, and Vue components:

| Layer | What's covered |
|---|---|
| **Stores** | Exercise/set CRUD, Epley 1RM, PR detection, bodyweight stats, preference toggles, weekly goal and streak, sync fuzzing |
| **Composables** | Theme switching, color modes, auth flows (OAuth, email, sign-up with duplicate detection), undo toast, swipe-to-dismiss, focus trap, haptics, PR burst, tag recovery/volume |
| **Library** | Sync queue debouncing/coalescing, conflict resolver (last-write-wins, merge strategies), CSS/meta/manifest/SEO/theme-contrast/vercel-headers regression suites, CSV import, data export, plate calculator |
| **Components** | WorkoutTracker, BodyweightTracker, AuthScreen, ExerciseGraph, OnboardingScreen, CalendarView, ErrorBoundary, SkeletonLoader, MuscleGroupChart/Recovery, PR target, accessibility attributes |

```bash
npm test           # run all tests
npx vitest --ui    # interactive test explorer
npm run scorecard  # logging, speed and contrast scores (docs/evals.md)
```

### CI Pipeline

GitHub Actions runs on every push and PR to `master`:

1. `npm ci` — deterministic install
2. `npm run lint` — ESLint with Vue plugin (0 errors)
3. `npm run build` — Vite production build
4. `npm test` — full test suite
5. **Lighthouse CI** (PRs only) — runs `@lhci/cli autorun` against `npm run preview` and asserts category budgets (accessibility ≥ 0.87 as a hard gate — the observed baseline, to be ratcheted toward 0.9 as the failing audits are fixed; performance/best-practices/SEO as advisory warnings). Config in `lighthouserc.json`; full HTML reports upload as the `lighthouse-report` artifact. Complements the static 512 KB JS bundle budget with real rendered-page Core Web Vitals.

### Code Quality

- **TypeScript** in strict mode — typed stores, composables, and library modules with exported interfaces (`Exercise`, `WorkoutSet`, `BodyweightEntry`, `FeatureFlags`)
- **ESLint** with `eslint-plugin-vue/recommended` + `typescript-eslint` — enforced via CI and pre-commit hook
- **Husky + lint-staged** — lints staged `.js` and `.vue` files before every commit
- **Error boundary** — global Vue error handler with graceful fallback UI
- **Accessibility** — ARIA attributes, keyboard navigation, focus management on modals

---

## Performance

- **Code splitting** — tab content (`WorkoutTracker`, `CalendarView`, `BodyweightTracker`) lazy-loaded via `defineAsyncComponent` with dynamic imports
- **Local-first architecture** — UI updates instantly via Pinia + localStorage; Supabase syncs in background
- **PWA pre-caching** — Workbox service worker pre-caches all static assets for offline use
- **Zero external UI/chart libraries** — hand-rolled SVG charts and CSS-only components keep the bundle lean (~300 KB gzipped JS)

---

## Getting Started

```bash
git clone https://github.com/aschung212/Lift.git
cd lift
npm install
```

Create `.env.local` with your Supabase credentials:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

`.env.local` is gitignored, so a **git worktree** (`.claude/worktrees/…`) starts without it — and a build made there ships with no Supabase at all: the auth screen reads "Supabase not configured", and a native app built from that bundle carries the same. Copy only the two client lines across before building there (the file also holds admin-only secrets):

```bash
grep -E '^VITE_SUPABASE_(URL|ANON_KEY)=' ~/development/lift/.env.local > .env.local
```

`grep -l supabase.co dist/assets/*.js` after a build proves the URL made it in.

Run the Supabase migration in `supabase/migration.sql` to create the required tables and RLS policies, then:

```bash
npm run dev   # http://localhost:5173
```

### Production build

```bash
npm run build    # outputs to dist/
npm run preview  # preview production build locally
```

### Deploy

Push to GitHub, connect to [Vercel](https://vercel.com), and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as environment variables in the Vercel dashboard. Enable Google as an OAuth provider in Supabase and add your Vercel domain to the allowed redirect URLs. Set up custom SMTP (Authentication → Emails) before anyone else signs up: the built-in sender only delivers to the project's own team. For password resets, add `{{ .Token }}` to the **Reset Password** email template (Authentication → Email Templates): the app verifies that code in place, which is the only reset path that works inside the native build (the emailed link only completes in the browser that requested it).

Production is **not** deployed by Vercel's git integration: `vercel.json` sets `git.deploymentEnabled: { master: false }`, and CI's `deploy-production` job builds and deploys after `migrate-db` has applied the schema, so new code never reaches users ahead of the column it reads. PR branches still get git-integration previews as usual. That job needs three repository secrets — `VERCEL_TOKEN` (create at <https://vercel.com/account/tokens>) plus `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` (the `orgId`/`projectId` in `.vercel/project.json` after running `vercel link`). Without them nothing reaches production, so the job fails fast and says exactly that.

Supabase pauses a Free Plan project after about a week of low activity, which takes sign-in, sync and deploys down until it is resumed from the [dashboard](https://supabase.com/dashboard). The `Supabase keep-alive` workflow reads one table four times a day to prevent that, and posts to Slack if production doesn't answer.

### Native iOS build (Capacitor)

The PWA is wrapped with [Capacitor 8](https://capacitorjs.com) for the App Store. The
shared config lives in `capacitor.config.ts` (`appId: com.aschung212.lift`), and the
native `ios/` project **is committed** — it is the App Store build: the icon, the launch
screen, `PrivacyInfo.xcprivacy`, the HealthKit entitlement and the build settings live in
git like any other shipping artifact. Capacitor's own `ios/.gitignore` keeps the generated
parts out (`App/App/public`, `capacitor.config.json`, `DerivedData`, `xcuserdata`), which
is why a fresh clone must sync once before Xcode can build:

```bash
# Build the web bundle and sync it into the native project (also stamps the version)
npm run cap:build        # = build + cap sync (+ configure-ios.mjs) + guard:dev-surface --native + guard:native-config

# Open the project in Xcode, then build & run on a Simulator or your iPhone
npm run cap:open:ios
```

`cap:build` sets `CAPACITOR_BUILD=true` on **both** halves — the `vite build` and the
`cap sync` — because that is the release discriminator: `vite.config.js` reads it to
disable the service worker (#532), and `capacitor.config.ts` reads it to ignore
`CAPACITOR_DEV_URL` (LIFT-1435). A `VAR=value cmd` prefix binds to one command, so the
duplication is deliberate. Live reload is unaffected: `CAPACITOR_DEV_URL=http://192.168.1.x:5173
npx cap sync` sets no such flag and still points the WebView at the Vite dev server, and
`npx cap run ios --live-reload` (Capacitor's own route, which writes the same `server.url`
into the generated config and reverts it on Ctrl-C) builds again now that `ios.scheme` no
longer names a scheme the project does not have — #1442. The last step,
`npm run guard:native-config` (`scripts/check-native-release-config.mjs`), re-reads the
`capacitor.config.json` that `cap sync` actually emitted and fails the build if it carries
`server.url`, `cleartext` or `allowNavigation`, or if the web bundle was never
copied in or carries no hosted Supabase URL (a build with no `.env.local`, where nobody can sign in):
that file is gitignored and copied into the `.ipa`, so it is what an archive really ships,
and a bundle that loads its whole UI from a LAN dev server is indistinguishable from a good
one until it is installed. Run it by hand any time you are unsure what state the native
project is in; the same script also runs (in `--warn` mode) at the end of **every** sync,
including the live-reload one that creates that state. It is not a CI step — the file it
reads is generated and gitignored, so CI never has one to check.

The step before it, `npm run guard:dev-surface -- --native`, is the same guard CI runs
against `dist/`, pointed at `ios/App/App/public` — the copied bundle the `.ipa` embeds
(LIFT-1454). Every other run of that guard inspects a bundle some automated environment
produced; `cap:build` builds its own locally, so until this step existed the App Store
build was the one bundle nothing had ever checked. `import.meta.env.DEV` is false under
`vite build`, so the way a dev surface gets in is `VITE_E2E` being true in the archiving
shell — and Vite reads `.env.local` / `.env.*` for every build, so a stray line in an
untracked file is enough to ship the "Continue as Dev" auth bypass and the Settings dev
tools to the App Store. It scans the copy rather than the `dist/` it came from for the
same reason `guard:native-config` reads the emitted config rather than the TypeScript, and
it resolves its directories from the platform table in
`scripts/check-native-release-config.mjs`, so a second platform is covered by being
declared once. Like its sibling it is not a CI step (that tree is generated and
gitignored), and like its sibling it also runs in `--warn` mode from the
`capacitor:sync:after` hook — because `cap:build` is not the only thing that writes the
tree: a plain `VITE_E2E=true npm run build && npx cap sync` copies the leak in and leaves a
`capacitor.config.json` that `guard:native-config` finds perfectly clean.

Every `npx cap sync` also runs `scripts/configure-ios.mjs` (first in the
`capacitor:sync:after` hook in `package.json`). On the committed project the only thing it changes is the
version pair: `MARKETING_VERSION` from `package.json` and `CURRENT_PROJECT_VERSION` from
the commit count on the current branch, so every archive cut from `master` carries a build
number App Store Connect accepts as newer than the last — bump `package.json`'s version
for a new App Store version, never the project file. If the project is ever regenerated
(`rm -rf ios && npx cap add ios --packagemanager SPM`), the same hook re-applies
everything the stock template lacks: the HealthKit usage strings and the
`ITSAppUsesNonExemptEncryption` export-compliance key in `Info.plist`, the
`com.apple.developer.healthkit` entitlement wired into the App target, the iOS 16.0
deployment target, iPhone-only `TARGETED_DEVICE_FAMILY`, and `PrivacyInfo.xcprivacy` wired
into Copy Bundle Resources. It is idempotent and can be run by hand with
`npm run cap:configure:ios`; `scripts/__tests__/configure-ios.test.mjs` runs it against
the real template shipped in `@capacitor/cli` **and** asserts the committed project already
carries all of it, so a setting flipped by hand in Xcode fails CI. The icon and the native
launch screen come from the same sources as the PWA's: `public/icon-source.png` is copied
into the asset catalog, and `node scripts/generate-launch-screens.js --native` renders the
Eternal mark at 2732×2732 into `Splash.imageset`. The Simulator needs no signing; a
physical iPhone needs a signing team, and a free Personal Team works, HealthKit included.
**Settings → Data & Privacy → Apple Health** appears only in this build (HealthKit has no web API). Re-run
`npm run cap:build` after any web change to re-sync the `dist/` bundle into the native
shell.

---

## Project Structure

```
├── public/
│   ├── icon.svg
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── apple-touch-icon.png
│   └── launch/                 # iOS PWA launch screens (apple-touch-startup-image), per device
├── scripts/
│   ├── generate-icons.js
│   └── generate-launch-screens.js  # Renders themed iOS launch PNGs (pure Node, no deps)
├── src/
│   ├── components/
│   │   ├── ExerciseGraph.vue    # Per-exercise SVG line chart (time-proportional)
│   │   ├── ErrorBoundary.vue    # Global error handler with fallback UI
│   │   └── __tests__/           # Component tests (159 tests)
│   ├── views/                   # Screens that use the stores
│   │   ├── WorkoutTracker.vue   # Exercise list, detail modal, log/edit modal, rest timer, tags
│   │   ├── SettingsSheet.vue    # Settings list and its pages
│   │   ├── CalendarView.vue     # Monthly/weekly calendar, PR map, set detail, tag filtering
│   │   ├── BodyweightTracker.vue # Weight log, period stats, SVG chart, low/high badges
│   │   ├── AuthScreen.vue       # Email/password + Google sign-in
│   │   ├── OnboardingScreen.vue # Welcome flow with 3 entry paths
│   ├── composables/
│   │   ├── useTheme.ts              # Themes, mode (light/auto/dark), glass toggle, rest timer toggle
│   │   ├── useAuth.ts               # Supabase session, OAuth + email auth, store init on sign-in
│   │   ├── useAnalytics.ts          # Lightweight event logging
│   │   ├── useUndoToast.ts          # Undo toast with timed rollback
│   │   ├── useSwipeToDismiss.ts     # Touch gesture dismissal for modals and sheets
│   │   └── __tests__/               # Composable tests (43 tests)
│   ├── stores/
│   │   ├── workout.ts           # Exercises + sets CRUD, Epley 1RM, PR getter, tags, Supabase sync
│   │   ├── bodyweight.ts        # Weight entries CRUD, min/max getters, Supabase sync
│   │   ├── preferences.ts       # Feature toggles (tab visibility), Supabase sync
│   │   ├── progression.ts       # Weekly training goal and streak, Supabase sync
│   │   └── __tests__/           # Store tests (76 tests)
│   ├── lib/
│   │   ├── supabase.ts          # Supabase client singleton
│   │   ├── migrate.ts           # One-time localStorage → Supabase migration
│   │   ├── syncQueue.ts         # Debounced sync queue for batching Supabase writes
│   │   ├── conflictResolver.ts  # Last-write-wins conflict resolution for multi-device sync
│   │   ├── setConflict.ts       # Per-set last-write-wins: each set resolved by its own stamp
│   │   ├── tagColors.ts         # Theme-aware tag color mapping
│   │   ├── uuid.ts              # UUID generation utility
│   │   └── __tests__/           # Library tests (21 tests)
│   ├── App.vue                  # Tab bar, settings sheet, theme picker, auth gate
│   ├── main.ts                  # App entry point
│   └── index.css                # All theme tokens, glass tokens, component styles
├── supabase/
│   └── migration.sql            # Creates exercises, sets, bodyweight_entries with RLS
├── .github/
│   ├── workflows/ci.yml         # GitHub Actions: lint, build, test
│   ├── ISSUE_TEMPLATE/          # Bug report and feature request templates
│   └── pull_request_template.md # PR template with checklist
├── CONTRIBUTING.md               # Contribution guide with setup, conventions, and PR process
├── index.html
├── vite.config.js
├── vitest.config.js
├── eslint.config.js
└── vercel.json
```

---

## Installing on Mobile

- **iOS (Safari):** Share → "Add to Home Screen" → launches in standalone mode with portrait lock
- **Android (Chrome):** Menu → "Add to Home Screen" or install prompt
- Once installed, all assets are pre-cached by the Workbox service worker for offline use
- The PWA manifest enforces portrait orientation when installed

---

## License

MIT
