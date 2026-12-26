// @layer unit. S16 R41 (amendment of 09.12.2026), review W4, W6, W7: the league notice's texts and actions per watch
// state and switch phase, the dated unknown-since time, and the one read-back after a switch.
import { describe, expect, it } from 'vitest';
import {
  leagueNoticeOf,
  sinceText,
  switchedPhaseOf,
  type LeagueNoticeWatch,
  type LeagueSwitchPhase,
} from './league-notice.ts';

const KNOWN = {
  configured: 'Forbidden Rites',
  list: 'known',
  listed: true,
  offered: null,
  dismissed: false,
  unknownSinceMs: null,
} as const satisfies LeagueNoticeWatch;
const IDLE = { kind: 'idle' } as const satisfies LeagueSwitchPhase;
const NOW = new Date(2026, 11, 11, 21, 5).getTime();
const of = (watch: Partial<LeagueNoticeWatch>, phase: LeagueSwitchPhase = IDLE) =>
  leagueNoticeOf({ game: 'PoE2', watch: { ...KNOWN, ...watch }, phase, nowMs: NOW });

describe('leagueNoticeOf', () => {
  it('a listed league with nothing offered, or the offer dismissed, shows nothing', () => {
    expect(of({})).toBeNull();
    expect(of({ offered: 'Conquerors of Wraeclast', dismissed: true })).toBeNull();
  });

  it('a new league offers Switch and Dismiss', () => {
    expect(of({ offered: 'Conquerors of Wraeclast' })).toEqual({
      tone: 'info',
      text: 'New PoE2 league: Conquerors of Wraeclast',
      switchTo: 'Conquerors of Wraeclast',
      switchText: 'Switch',
      dismiss: 'Conquerors of Wraeclast',
      busy: false,
    });
  });

  it('W4: a league no longer listed is loud, its button names the league it moves to, and it cannot be dismissed', () => {
    expect(of({ listed: false, offered: 'Conquerors of Wraeclast', dismissed: true })).toEqual({
      tone: 'loud',
      text: 'Your PoE2 league Forbidden Rites is no longer listed',
      switchTo: 'Conquerors of Wraeclast',
      switchText: 'Switch to Conquerors of Wraeclast',
      dismiss: null,
      busy: false,
    });
  });

  it('W4: an unknown list is a quiet fact with its time, dated when from an earlier day, and no action', () => {
    const today = new Date(2026, 11, 11, 18, 27).getTime();
    expect(of({ list: 'unknown', listed: null, unknownSinceMs: today })).toEqual({
      tone: 'quiet',
      text: 'PoE2 league list unknown since 18:27',
      switchTo: null,
      switchText: null,
      dismiss: null,
      busy: false,
    });
    const before = new Date(2026, 11, 9, 18, 27).getTime();
    expect(of({ list: 'unknown', listed: null, unknownSinceMs: before })?.text).toBe(
      'PoE2 league list unknown since 09.12.2026 18:27',
    );
  });

  it('a switch shows switching (busy), switched, and a failure naming the league that stays', () => {
    const league = 'Conquerors of Wraeclast';
    expect(of({}, { kind: 'switching', league })).toMatchObject({ tone: 'info', busy: true });
    expect(of({}, { kind: 'switched', league })).toMatchObject({
      tone: 'ok',
      text: 'PoE2 switched to Conquerors of Wraeclast',
    });
    expect(of({}, { kind: 'failed', league, reason: 'the daemon does not answer' })).toEqual({
      tone: 'loud',
      text: 'Switch failed: the daemon does not answer. Forbidden Rites stays',
      switchTo: league,
      switchText: `Switch to ${league}`,
      dismiss: null,
      busy: false,
    });
  });

  it('W4: a failed switch while the list is unknown offers no Switch (it would be refused again)', () => {
    const league = 'Conquerors of Wraeclast';
    const failed = { kind: 'failed', league, reason: 'the league list is unknown' } as const;
    expect(of({ list: 'unknown', listed: null, unknownSinceMs: NOW }, failed)).toMatchObject({
      tone: 'loud',
      switchTo: null,
      switchText: null,
    });
  });

  it('W7: a watch that could not be read is a quiet line naming why, no action', () => {
    expect(of({}, { kind: 'unread', reason: 'the daemon does not answer' })).toEqual({
      tone: 'quiet',
      text: 'Could not read the PoE2 league: the daemon does not answer',
      switchTo: null,
      switchText: null,
      dismiss: null,
      busy: false,
    });
  });
});

describe('switchedPhaseOf', () => {
  it('switched only once the daemon names the league; otherwise failed, naming why', () => {
    const league = 'Conquerors of Wraeclast';
    expect(switchedPhaseOf(league, league)).toEqual({ kind: 'switched', league });
    expect(switchedPhaseOf(league, 'Forbidden Rites')).toEqual({
      kind: 'failed',
      league,
      reason: 'the daemon still names the old league',
    });
    expect(switchedPhaseOf(league, null)).toMatchObject({ kind: 'failed' });
  });
});

describe('sinceText', () => {
  it('HH:MM today, DD.MM.YYYY HH:MM on an earlier day', () => {
    expect(sinceText(new Date(2026, 11, 11, 7, 3).getTime(), NOW)).toBe('07:03');
    expect(sinceText(new Date(2026, 10, 30, 23, 59).getTime(), NOW)).toBe('30.11.2026 23:59');
    // No clock (the price panel): the date is always written.
    expect(sinceText(new Date(2026, 11, 11, 7, 3).getTime(), null)).toBe('11.12.2026 07:03');
  });
});
