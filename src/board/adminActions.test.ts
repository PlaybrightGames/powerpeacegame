import { describe, it, expect } from 'vitest';
import { adminVerbsFor, nextFacingOf, ADMIN_LABEL, hostControlsOn, placingBlockedByPause, showsPausedNotice } from './adminActions';

const facility = { kind: 'facility', nation: 'B' };
const unit = { kind: 'unit', nation: 'B' };

describe('adminVerbsFor', () => {
  it('gives the host every verb on another nation’s building', () => {
    expect(adminVerbsFor({ role: 'Admin', piece: facility, paused: false })).toEqual([
      'rotate',
      'move',
      'unplace',
    ]);
  });

  it('offers a player NOTHING, even on their own piece', () => {
    // The founder's rule: a nation commits when it places. Only the host corrects the board.
    expect(adminVerbsFor({ role: 'Player', piece: { kind: 'facility', nation: 'A' }, paused: false })).toEqual([]);
  });

  it('offers nothing when nobody is signed in', () => {
    expect(adminVerbsFor({ role: null, piece: facility, paused: false })).toEqual([]);
    expect(adminVerbsFor({ role: undefined, piece: facility, paused: false })).toEqual([]);
  });

  it('does not offer rotate for a unit, which stores no facing', () => {
    expect(adminVerbsFor({ role: 'Admin', piece: unit, paused: false })).toEqual(['move', 'unplace']);
  });

  it('still offers them while the game is PAUSED — the host is exempt', () => {
    // Players lose every verb while paused; fixing the board is exactly when the host needs these.
    expect(adminVerbsFor({ role: 'Admin', piece: facility, paused: true })).toEqual([
      'rotate',
      'move',
      'unplace',
    ]);
  });

  it('offers nothing with no piece selected', () => {
    expect(adminVerbsFor({ role: 'Admin', piece: null, paused: false })).toEqual([]);
  });
});

describe('nextFacingOf', () => {
  it('steps a quarter turn and wraps', () => {
    expect(nextFacingOf(0)).toBe(90);
    expect(nextFacingOf(270)).toBe(0);
  });

  it('starts the cycle from a row that has no facing yet', () => {
    expect(nextFacingOf(null)).toBe(90);
    expect(nextFacingOf(undefined)).toBe(90);
    expect(nextFacingOf(45)).toBe(90);
  });

  it('accepts a numeric that arrived as a string over the wire', () => {
    expect(nextFacingOf('180')).toBe(270);
  });

  it('returns to the start after four steps', () => {
    expect([0, 0, 0, 0].reduce((f) => nextFacingOf(f), 0)).toBe(0);
  });
});

describe('ADMIN_LABEL', () => {
  it('says "Take off board", not "Delete" — the row survives', () => {
    expect(ADMIN_LABEL.unplace).toBe('Take off board');
    expect(ADMIN_LABEL.unplace.toLowerCase()).not.toContain('delete');
  });
});

// Founder, 2026-12-17: a switch for the host's own controls, "so I can actually see what the nation
// sees. When the admin control option is on, the admin should also be allowed to place facilities
// while the game is paused."
describe('hostControlsOn', () => {
  it('is on for the host with the switch on, and off otherwise', () => {
    expect(hostControlsOn('Admin', true)).toBe(true);
    expect(hostControlsOn('Admin', false)).toBe(false);
  });
  it('is never on for a player, whatever is stored', () => {
    expect(hostControlsOn('Player', true)).toBe(false);
    expect(hostControlsOn(null, true)).toBe(false);
  });
});

describe('placingBlockedByPause', () => {
  it('never blocks a running game', () => {
    expect(placingBlockedByPause({ paused: false, hostControls: false, kind: 'unit' })).toBe(false);
  });
  it('lets the host with controls on place a facility while paused', () => {
    expect(placingBlockedByPause({ paused: true, hostControls: true, kind: 'facility' })).toBe(false);
  });
  // Founder, 2026-12-26: "I really just need the host to be able to place things without starting the game".
  it('lets the host with controls on place a unit or settlement while paused too', () => {
    expect(placingBlockedByPause({ paused: true, hostControls: true, kind: 'unit' })).toBe(false);
    expect(placingBlockedByPause({ paused: true, hostControls: true, kind: 'settlement' })).toBe(false);
    expect(placingBlockedByPause({ paused: true, hostControls: true, kind: null })).toBe(false);
  });
  it('blocks the host with controls off, exactly as a nation sees it', () => {
    expect(placingBlockedByPause({ paused: true, hostControls: false, kind: 'facility' })).toBe(true);
  });
});

// Regression (2026-12-17): the host, Admin on, with nothing picked yet on a paused game was told
// "nothing can be changed until the host resumes it" — though they can place facilities.
describe('showsPausedNotice', () => {
  it('stays quiet for the host before a piece is picked', () => {
    expect(showsPausedNotice({ paused: true, hostControls: true, kind: undefined })).toBe(false);
    expect(showsPausedNotice({ paused: true, hostControls: true, kind: 'facility' })).toBe(false);
  });
  it('stays quiet for the host whatever they pick — they can place anything while paused', () => {
    expect(showsPausedNotice({ paused: true, hostControls: true, kind: 'unit' })).toBe(false);
  });
  it('shows to a player, or the host with Admin off, whatever is picked', () => {
    expect(showsPausedNotice({ paused: true, hostControls: false, kind: undefined })).toBe(true);
    expect(showsPausedNotice({ paused: true, hostControls: false, kind: 'facility' })).toBe(true);
  });
  it('never shows while the game runs', () => {
    expect(showsPausedNotice({ paused: false, hostControls: false, kind: undefined })).toBe(false);
  });
});
