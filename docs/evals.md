# Evals

`npm run scorecard` prints every score beside the baseline in `scripts/evals/baseline.json` and exits 1 if a held one got worse. It takes about a minute. Use it before and after a change to the logging flow, the suggestions, or how screens look.

| Command | What it scores |
| --- | --- |
| `npm run eval:replay` | How often Save already offers the set that was logged (the one-tap rate), and how often the first guess at the day's muscle groups is right |
| `npm run eval:speed` | Tap to next screen update for four actions, with 500 and 5,000 sets, on a processor slowed four times |
| `npm run eval:contrast` | Text contrast as drawn, on five screens in every theme, light and dark |
| `npm run eval:simplicity` | How much code there is to understand |
| `npm run eval:data` | Data safety: how many drills and random histories end with no set lost, doubled or changed. Not part of the scorecard, because `npm test` already fails on it |

`npm run eval:deploy` is separate from the scorecard, because it scores past merges rather than your working copy: how long each took to go live, and which jobs decided it. It needs the `gh` CLI, signed in.

The browser evals need Playwright's Chromium (`npx playwright install chromium`), or `EVAL_CHROMIUM` set to another build's path.

## History replay

The replay goes through a history set by set. Each time it asks the app what it would offer, knowing only what came earlier. It mounts the real store and composables, so there is no copy of the rules to fall out of date.

By default it scores four invented lifters: one who repeats the same sets, one who builds to a top set and backs off, one who adds a rep each session, and one who goes by feel. Their scores are held by `scripts/evals/__tests__/replay.test.ts`, which runs with `npm test`. When a change raises one, raise the baseline in the same commit.

To score a real history, export it from Settings:

```sh
HISTORY=~/Downloads/logbook-export.json npm run eval:replay
HISTORY=~/Downloads/logbook-export.json MISSES=30 npm run eval:replay   # list the latest misses
```

- **Never commit an export.** It is someone's training log.
- **The latest eight weeks are hidden** until `FINAL=1`. Tune on the rest, and look at them once, when the change is finished.
- The app fills in the next set, so recent history partly reflects its own suggestions. Older sets are the fairer test.
- The JSON export leaves out gyms and the plate-calculator setting, so the session guess is scored on muscle groups alone and every exercise is treated as typed.

### Climbing it

A climb is a loop, not one change: list the misses, try one rule, keep it only if it earns its place, and go again on top of what was kept. Keep a rule when it gains at least half a point and helps in most of five separate stretches of the history. Stop at the target, or after three ideas in a row that fail that test. Score the hidden weeks once, at the end. What was tried and dropped is in [`architecture/training.md`](architecture/training.md).

## Data safety

The score is how many drills pass, and it has to be all of them. A drill is something that happens to a real lifter: training through a dead spot, using two phones, opening a second tab, letting a session expire, importing the same file twice. `src/__tests__/dataSafety/world.ts` gives each device its own localStorage, IndexedDB and tabs, and runs the app's real stores, sync queue and sign-in on it against one shared fake server.

Drills only cover what somebody thought of, so `dataSafetyRandom.test.ts` plays random histories on two phones and checks the same rule at the end. `npm test` plays 12 and `npm run eval:data` plays 500:

```sh
DATA_SAFETY_SEEDS=6000 npm run eval:data
DATA_SAFETY_FIRST_SEED=2150 DATA_SAFETY_SEEDS=1 npm run eval:data   # play one again
```

A failure prints its steps. Reproduce it as a drill, fix it, and go again. The first run of the loop (December 2026) went from 10 of 20 drills to all 31, and the random histories turned up seven bugs nobody had reported.

What it does not cover: the fake server answers instantly and in order, so races between two requests are out of its reach. And when two phones change the same set, either change may win. The check is only that one of them does.

## Simplicity

Three counts over the app's own code, tests left out. Comments, layout and punctuation do not count, so reformatting changes nothing and explaining more costs nothing.

- **Parts:** the names, values and keywords in scripts, templates and styles.
- **Branches:** the places the code can go two ways.
- **Knotted:** functions with more than 15 branches.

`npm run eval:simplicity -- --list` names the knotted functions and the largest files. The scorecard shows the counts beside the baseline without judging them, because a new feature is allowed to add code.

### Climbing it

The app must behave the same afterwards. Take one kind of excess at a time, and keep the change only if the counts fall, every test passes and the screens look the same as in the old build. When logic is rewritten rather than deleted, run the old and new versions side by side on a few thousand random inputs before removing the old one. Never shorten names or squeeze lines to move the count.

The first climb (December 2026) took parts from 113,076 to 107,191, branches from 4,440 to 4,301 and knotted functions from 21 to 17. It removed styles and helpers nothing used, wrote each theme's colors once, and merged copies of the CSV importers, banners and coach analytics.

Looked at and left alone:

- The two store `_fetchFromSupabase` methods are the most knotted code left. A mistake there loses training data, so they need their own change with sync drills, not a tidy-up.
- The two switch styles (`iosToggle`, `glassToggle`) look different on purpose.

## Speed

Identical builds differ by 20 ms or so, so the scorecard shows times without judging them. To judge a change, build the old version somewhere and run both turn about:

```sh
npm run eval:speed -- --base /path/to/old/dist --runs 15
```

The old build needs the variables `buildApp()` sets in `scripts/evals/browser.mjs`, or guest mode is missing. Count a win only when it is larger than the spread in brackets. These are for comparing versions and are not iPhone timings.
