import { mergeConfig } from 'vitest/config'
import base from './vitest.config.js'

/** Runs the history replay as a report: `npm run eval:replay`. Not part of `npm test`. */
export default mergeConfig(base, {
  test: { include: ['scripts/evals/report.eval.ts'], testTimeout: 600_000 },
})
