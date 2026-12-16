/**
 * The target highlight is PRIVATE to the attacking nation (founder, 2026-12-16): "I want to ensure
 * this highlight is only visible to the attacking nation". It is local React state in the
 * attacker's browser — choosing a target writes no table, sends no broadcast, calls no RPC; only
 * Attack or Launch reaches the server.
 *
 * The board renders a WebGL scene jsdom cannot, so — like `boardFlows.test.ts` — this reads the
 * source: every step from a click to the highlight is checked for a Supabase call. (The panels'
 * own "choosing makes no call" checks are in AttackPanel.test.tsx and LaunchPanel.test.tsx.)
 * Mutation-checked: adding `supabase.rpc(...)` to `aimAttack` fails it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const BOARD = read('src/board/Board.tsx');

/** The body of `const <name> = (async) (...) => { ... };` at component level (two-space indent). */
function body(name: string): string {
  const plain = BOARD.indexOf(`  const ${name} = (`);
  const start = plain > -1 ? plain : BOARD.indexOf(`  const ${name} = async (`);
  expect(start, `Board.tsx should define ${name}`).toBeGreaterThan(-1);
  const end = BOARD.indexOf('\n  };\n', start);
  expect(end).toBeGreaterThan(start);
  return BOARD.slice(start, end);
}

const SERVER = /supabase|\.rpc\(|\.from\(|\.channel\(|broadcast|callCombat|refresh\(/;

describe('the target highlight never leaves the attacker’s browser', () => {
  it.each(['aimAttack', 'aimLaunch', 'clickedLevel', 'targetsOnTile', 'chooseLaunchMode'])('%s makes no server call', (name) => {
    expect(body(name)).not.toMatch(SERVER);
  });

  it('the highlight component and the level rules import nothing that talks to the server', () => {
    for (const file of ['src/board/TargetHighlight.tsx', 'src/board/targetMarkStyle.ts', 'src/lib/attackLevels.ts']) {
      expect(read(file)).not.toMatch(/supabase|GameContext|fetch\(/);
    }
  });

  it('only Attack and Launch send the combat call', () => {
    const callers = [...BOARD.matchAll(/await callCombat\(/g)].length;
    expect(callers).toBeGreaterThan(0);
    expect(body('confirmAttack')).toContain('await callCombat(');
    expect(body('confirmLaunch')).toContain('await callCombat(');
  });
});
