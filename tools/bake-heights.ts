/**
 * bake-heights.ts — CLI: the HEIGHTS step of planet art processing, run on its own.
 *
 * `tools/bake-planet.ts` already runs this step at the end of every bake (founder, 2026-12-16:
 * "Yes, chain them"), so new art gets its heights without a second command. Run this directly
 * after a change to the procedural generator or to `BAKED_SLOTS`, or with `--check` to report only:
 *
 *     npx vite-node tools/bake-heights.ts            # write migrations for changed maps
 *     npx vite-node tools/bake-heights.ts -- --check # report only; exits 1 when anything is stale
 *
 * The logic lives in `tools/heightsStep.ts`; `src/board/shippedHeights.test.ts` is the same check
 * as a test.
 */
import { runHeightsStep } from './heightsStep';

const check = process.argv.includes('--check');
const { stale } = runHeightsStep({ check });
process.exit(check && stale > 0 ? 1 : 0);
