/**
 * One flow at a time on the board: every flow a piece's card starts drops an open launch or attack.
 *
 * REGRESSION (review 2026-12-15, F9): "Link to a neighbour" and "Send resources" (a Launcher's card
 * offers both, beside Launch) started their flow with the launch still armed, so a click on the board
 * meant for the link aimed the missile, and the transfer panel opened over a live launch.
 *
 * The board itself renders a WebGL scene that jsdom cannot, so — like `scalingGuards.test.ts` — this
 * reads the source and checks each flow's starter clears the combat state. Mutation-checked: deleting
 * the call from either starter fails it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOARD = readFileSync(join(process.cwd(), 'src/board/Board.tsx'), 'utf8');

/** The body of `const <name> = (...) => { ... };` at component level (two-space indent). */
function starter(name: string): string {
  const start = BOARD.indexOf(`  const ${name} = (`);
  expect(start, `Board.tsx should define ${name}`).toBeGreaterThan(-1);
  const end = BOARD.indexOf('\n  };\n', start);
  expect(end).toBeGreaterThan(start);
  return BOARD.slice(start, end);
}

describe('board flows drop an open launch or attack', () => {
  it('clearCombat clears every piece of combat state', () => {
    const body = starter('clearCombat');
    for (const setter of ['setCombatSubject(null)', 'setLaunchTarget(null)', 'setAttackTarget(null)', 'setCombatStatus(null)', "setLaunchMode('one')", 'setLaunchTarget2(null)', 'setAimSecond(false)']) {
      expect(body).toContain(setter);
    }
  });

  it.each(['startLinkFrom', 'startTransfer', 'resetShip', 'closeCombat'])('%s clears it', (name) => {
    expect(starter(name)).toContain('clearCombat()');
  });

  it('a transfer started during a launch or attack hands the board back to placing', () => {
    expect(starter('startTransfer')).toMatch(/mode === 'launch' \|\| mode === 'attack'\) setMode\('place'\)/);
  });

  it('the card flows that reset the shipping flow (move, deliver, combat) go through resetShip', () => {
    for (const name of ['startMove', 'startDeliver', 'openCombat']) expect(starter(name)).toContain('resetShip()');
  });
});
