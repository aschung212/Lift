# Evals

`npm run scorecard` prints every score beside the baseline in `scripts/evals/baseline.json` and exits 1 if a held one got worse. It takes about a minute. Use it before and after a change to the logging flow, the suggestions, or how screens look.

| Command | What it scores |
| --- | --- |
| `npm run eval:replay` | How often Save already offers the set that was logged (the one-tap rate), and how often the first guess at the day's muscle groups is right |
| `npm run eval:speed` | Tap to next screen update for four actions, with 500 and 5,000 sets, on a processor slowed four times |
| `npm run eval:contrast` | Text contrast as drawn, on five screens in every theme, light and dark |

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

## Speed

Identical builds differ by 20 ms or so, so the scorecard shows times without judging them. To judge a change, build the old version somewhere and run both turn about:

```sh
npm run eval:speed -- --base /path/to/old/dist --runs 15
```

The old build needs the variables `buildApp()` sets in `scripts/evals/browser.mjs`, or guest mode is missing. Count a win only when it is larger than the spread in brackets. These are for comparing versions and are not iPhone timings.
