# AI Review

AI Review turns a lifter's training history into a prompt they can paste into any AI chat
they already use. Logbook never contacts an AI provider: there is no server, API key, quota
or consent step, and nothing leaves the app until the user copies or downloads the text.

An earlier version also had a server path (`api/coach.ts`, calling Anthropic behind a quota).
It was never switched on and was removed in December 2026, along with its client code. The
history is in git; the database side is described under "What is left in the database".

## How it works

1. The entry point is the labelled **AI Review** button in the Calendar tab's top bar. It
   appears once there are at least `MIN_SETS_FOR_REVIEW` (8) sets spread over two weeks
   (`coachReviewEligibility` in `src/lib/coachDigest.ts`).
2. `CoachSheet` offers a review depth, an optional profile, a bodyweight opt-out, **Copy to
   clipboard** and **Download file**.
3. `buildCoachPayload` assembles the training data, `buildAthleteBlock` the profile, and
   `buildCoachExportText` wraps both in the prompt.

| File | What it owns |
|---|---|
| `src/lib/aiCoach.ts` | The payload's types and size caps |
| `src/lib/coachDigest.ts` | Building the payload from the stores |
| `src/lib/coachAnalytics.ts` | Pre-computed statistics (the `derived` block) |
| `src/lib/coachProfile.ts` | The profile: experience, main goal, injuries, review depth |
| `src/lib/coachExport.ts` | The prompt and the export file |

## What the text contains

- **sets**: exercise, weight, reps, e1RM, date and time of day, the share of the best e1RM
  at the time, and whether it was a PR. Windowed to about 16 weeks.
- **personalRecords**: the lifetime best per exercise.
- **sessions**: one entry per training day with its tags and set count.
- **volume**, **consistency** and **focus**: weekly volume per tag, the weekly goal and
  streak, and the app's own overload suggestions.
- **bodyweight**: trend and change, unless the user turns it off.
- **derived**: progression per exercise, reliable 1RM, warmup ramps, session shape, weekly
  frequency, and intensity and rep distributions. The app computes these because a chat
  model drifts when it does arithmetic over hundreds of sets.

User ids, email and row ids are never included. Exercise names are free text, so the prompt
tells the model to treat everything in the data block as data.

Equipment type comes from the synced `Exercise.equipment` value where one was set, and from
the exercise's name otherwise. `exerciseOrder` uses only real `createdAt` timestamps.

## The profile

Three questions, all optional: experience, main goal, and injuries or limitations. It is
stored in the synced preferences blob and included only when the user copies or downloads a
review. Older profiles carried more fields (age, height, equipment, competition details);
they are dropped the next time the profile is read.

## What is left in the database

The tables `coach_usage`, `coach_usage_log`, `coach_consent` and `coach_global_spend`, and
the functions that wrote them, still exist and are unused. Dropping them is a separate,
irreversible change. Until then **`deleteAccount` must keep calling `delete_coach_data`**:
the tables hold per-user rows with no client delete policy, and
`architecturalInvariants.test.ts` fails if any user-scoped table is left without a deletion
path.
