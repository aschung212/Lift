# App Store submission — the path, in order

Everything Logbook needs to ship to TestFlight and the App Store, with what is done, what is
Aaron-only, and where each artifact lives. Parent epic: #216. The trigger fired on
2026-09-15 (Aaron chose to share the app with friends), so the "blocked-indefinite" issues
under #216 are live.

| # | Step | Who | Status | Where |
|---|------|-----|--------|-------|
| 1 | Enroll in the Apple Developer Program (individual, $99/yr) | Aaron | pending | developer.apple.com — needs payment + identity; approval takes a day or two |
| 2 | Native project committed: icon, launch screen, privacy manifest, iPhone-only, export-compliance key, version stamping | done | #1429 | `ios/`, `scripts/configure-ios.mjs` |
| 3 | Password reset in the app; native sign-in without Google | done | #1431 | `src/views/AuthScreen.vue`, `useAuth` |
| 4 | Privacy Policy + Terms at public URLs | done | #1432 | `/legal/privacy.html`, `/legal/terms.html` (source: `src/lib/legalCopy.ts`) |
| 5 | Custom SMTP configured in Supabase, so sign-up confirmation and reset emails reach people outside the project team | done | 2026-12-26; one real sign-up still to be tried | [Before anyone else uses it](#before-anyone-else-uses-it) |
| 6 | Supabase "Reset Password" email template includes `{{ .Token }}` | done | 2026-12-26 | Supabase → Authentication → Email Templates |
| 7 | App Store Connect record: name, category, URLs, App Privacy answers, age rating, medical-device and EU trader declarations | Aaron | pending | [listing.md](listing.md), [app-privacy.md](app-privacy.md) |
| 8 | Screenshots | Aaron | pending | [listing.md → Screenshots](listing.md#screenshots) |
| 9 | Archive + upload with Xcode 26 or later; TestFlight internal, then external with a public link | Aaron (runbook here) | pending | [testflight.md](testflight.md) |
| 10 | Review checklist + submit | Aaron | pending | [review-checklist.md](review-checklist.md) |

Not required for v1, tracked separately: native Google sign-in (#1426) and Sign in with
Apple (#542) ship together; Apple Health edits/deletions (#1422); HealthKit read (#543).

## Before anyone else uses it

This applies to the web app as much as the App Store build. Supabase's built-in email
sender [only delivers to addresses on the project's own team, a couple of messages an hour](https://supabase.com/docs/guides/auth/auth-smtp).
Until custom SMTP is set (Supabase → Authentication → Emails → SMTP Settings), a friend who
signs up with email never gets the confirmation, and nobody outside the team can reset a
password. It was set on 2026-12-26 to send through the contact address's own Gmail
(`smtp.gmail.com`, port 465) with a Google app password, capped at 30 emails an hour. Revoking
that app password stops these emails. The setting is not in this repo, so check it by hand:
sign up with an address that is not on the Supabase team and wait for the email. Google sign-in on the web and
"Continue without an account" do not depend on it.

## Things that are the same everywhere (do not retype)

- Bundle ID: `com.aschung212.lift` (`capacitor.config.ts`, pinned by `appMeta.test.ts`).
- Production site: `https://spa-rho-sandy.vercel.app` (CLAUDE.md is the source; never guess it).
- Privacy policy URL: `https://spa-rho-sandy.vercel.app/legal/privacy.html`.
- Terms URL: `https://spa-rho-sandy.vercel.app/legal/terms.html`.
- Support URL: `https://spa-rho-sandy.vercel.app/legal/support.html` (source: `SUPPORT_PAGE` in `src/lib/legalCopy.ts`).
  GitHub Issues needs an account, and guideline 1.5 asks for an easy way to make contact.
- Contact email: `aschung212@gmail.com` (the address the privacy policy names).
- Version: `MARKETING_VERSION` comes from `package.json` (`1.0.0`); the build number is the
  commit count and is stamped by `npm run cap:build`. Bump `package.json` for a new store
  version; archive from `master`.
