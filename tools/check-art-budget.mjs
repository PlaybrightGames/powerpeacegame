// Art weight budget — fails CI when the pack gets heavier, so download size stops being a
// thing we discover after a delivery.
//
//   node tools/check-art-budget.mjs            # check
//   node tools/check-art-budget.mjs --baseline # rewrite the baseline from what is on disk
//
// WHY. Every piece type placed anywhere on the board is downloaded by EVERY player, and the
// three baked planets are downloaded unconditionally on every board open. Measured 2026-12-07:
// 151.9 MB of pack, 34.3 MB of it mandatory, and one building (oil_refinery) at 60.9 MB / 659,574
// triangles. That is a multi-minute load and a likely tab crash on a mid-range phone, and the
// people it hurts leave quietly instead of filing a bug. See SCALING_AUDIT.md §2.6.
//
// HOW IT IS ENFORCED. The budgets below are the targets. The existing art already breaks them,
// and failing the build today would just block every unrelated change, so this is a RATCHET
// rather than a wall:
//
//   * a file that is within budget must stay within budget;
//   * a file that is already over budget is listed in art-budget-baseline.json, and may not get
//     ANY worse than the number recorded there;
//   * a brand-new file over budget fails immediately.
//
// So the pack can only get lighter. Bringing a baselined file under budget drops it from the
// list (run --baseline), and the entry is gone for good.
//
// The totals matter as much as the per-file numbers: GitHub Pages refuses to publish a site over
// 1 GB, and the pack is the whole of it.
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from './inspect-pieces.mjs';

const PIECES = 'public/packs/base/pieces';
const PLANETS = 'public/packs/base/planets';
const BASELINE = 'tools/art-budget-baseline.json';

// MB here is 1e6 bytes, matching how every other tool in tools/ reports size.
const BUDGET = {
  // A board piece is read at a few hundred pixels tall. 50k triangles is generous for that;
  // 5 MB is what a player on hotel wifi can absorb without noticing.
  piece:  { mb: 5,   tris: 50_000 },
  // A planet is the whole play surface and is always downloaded, so it gets more room — but it
  // is also the thing a player waits on before they can do anything.
  planet: { mb: 10,  tris: 400_000 },
  // The published site must stay well under GitHub Pages' 1 GB hard cap, with room for the art
  // still to come.
  packMb: 250,
};

const mb = (bytes) => bytes / 1e6;
const fmt = (n, d = 2) => n.toFixed(d);

function measure(dir, kind) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.glb'))
    .sort()
    .map((f) => {
      const path = join(dir, f);
      const bytes = statSync(path).size;
      // `inspect` reads the glTF properly (node transforms applied) for the triangle count.
      // Planets are voxel art and can trip its assumptions, so a failure degrades to
      // size-only rather than taking the check down with it.
      let tris = null;
      try {
        tris = inspect(path).triangles;
      } catch (err) {
        console.warn(`  ! ${f}: could not count triangles (${err.message}) — size-only check`);
      }
      return { kind, file: f, path, bytes, tris };
    });
}

const assets = [...measure(PIECES, 'piece'), ...measure(PLANETS, 'planet')];
if (assets.length === 0) {
  console.error('No .glb found under public/packs/base — is the pack checked out?');
  process.exit(1);
}

// --baseline: record today's over-budget files as the high-water mark.
if (process.argv.includes('--baseline')) {
  const over = {};
  for (const a of assets) {
    const b = BUDGET[a.kind];
    if (mb(a.bytes) > b.mb || (a.tris !== null && a.tris > b.tris)) {
      over[a.file] = { mb: Number(fmt(mb(a.bytes))), tris: a.tris };
    }
  }
  writeFileSync(
    BASELINE,
    `${JSON.stringify(
      {
        _comment:
          'High-water marks for art that is ALREADY over budget (see tools/check-art-budget.mjs). ' +
          'These may only shrink. Regenerate with: node tools/check-art-budget.mjs --baseline',
        _recorded: new Date().toISOString().slice(0, 10),
        over,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Baseline written: ${Object.keys(over).length} file(s) over budget recorded in ${BASELINE}`);
  process.exit(0);
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')).over ?? {} : {};
const failures = [];
const debt = [];

for (const a of assets) {
  const b = BUDGET[a.kind];
  const sizeMb = mb(a.bytes);
  const overSize = sizeMb > b.mb;
  const overTris = a.tris !== null && a.tris > b.tris;
  if (!overSize && !overTris) continue;

  const base = baseline[a.file];
  if (!base) {
    failures.push(
      `${a.file} is a NEW over-budget ${a.kind}: ${fmt(sizeMb)} MB / ${a.tris ?? '?'} tris ` +
        `(budget ${b.mb} MB / ${b.tris.toLocaleString()} tris)`,
    );
    continue;
  }
  // Known debt — but it must not grow. A little float slack so a rebuild that changes a few
  // bytes is not a failure.
  if (sizeMb > base.mb + 0.01) {
    failures.push(
      `${a.file} got HEAVIER: ${fmt(sizeMb)} MB, was ${fmt(base.mb)} MB at baseline. ` +
        `Art already over budget may only shrink.`,
    );
  } else if (base.tris !== null && a.tris !== null && a.tris > base.tris) {
    failures.push(
      `${a.file} gained triangles: ${a.tris.toLocaleString()}, was ${base.tris.toLocaleString()} ` +
        `at baseline. Art already over budget may only shrink.`,
    );
  } else {
    debt.push(`${a.file} ${fmt(sizeMb)} MB / ${a.tris?.toLocaleString() ?? '?'} tris`);
  }
}

const totalMb = mb(assets.reduce((s, a) => s + a.bytes, 0));
if (totalMb > BUDGET.packMb) {
  failures.push(
    `pack total is ${fmt(totalMb)} MB, over the ${BUDGET.packMb} MB budget. GitHub Pages refuses ` +
      `to publish a site over 1 GB and the pack is nearly all of it.`,
  );
}

console.log(
  `Art budget: ${assets.length} assets, ${fmt(totalMb)} MB total ` +
    `(budget ${BUDGET.packMb} MB). Per piece ${BUDGET.piece.mb} MB / ` +
    `${BUDGET.piece.tris.toLocaleString()} tris; per planet ${BUDGET.planet.mb} MB / ` +
    `${BUDGET.planet.tris.toLocaleString()} tris.`,
);

if (debt.length) {
  console.log(`\nKnown debt, held at baseline (${debt.length}) — these may only shrink:`);
  for (const d of debt) console.log(`  · ${d}`);
}

if (failures.length) {
  console.error(`\n✗ Art budget exceeded:\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(
    `\nOptions, cheapest first:\n` +
      `  1. Decimate in the DCC tool before export — a board piece does not need 50k+ triangles.\n` +
      `  2. Weld/dedup: npx vite-node tools/optimize-piece-glb.ts -- <in> <out> --weld\n` +
      `  3. Quantise + meshopt-compress. Typically 5-10x on geometry, and EXT_meshopt_compression\n` +
      `     decodes from the app's own bundle. Needs the decoder wired into AssetModel first.\n` +
      `  4. If the weight is genuinely needed, record it: node tools/check-art-budget.mjs --baseline\n` +
      `     — a deliberate, reviewable change, not a silent one.\n`,
  );
  process.exit(1);
}

console.log('\n✓ Art budget OK.');
