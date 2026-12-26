// @layer unit. S15a R27, AC28 (the switch part): a job row's switch from its owner's settings section, and the body a press writes.
import type { SettingsSection, WorkerRow } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { switchBody, switchNote, switchOf } from './switch-view.ts';

const row = ({ enabled }: { readonly enabled: boolean }): WorkerRow => ({
  name: 'ninja-poe2',
  game: 'poe2',
  enabled,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
});

const BOOLEAN_ENABLED = { type: 'object', properties: { enabled: { type: 'boolean' } } } as const;

const BOTH_GAMES = {
  properties: { enabled: { type: 'boolean' }, poe1Enabled: { type: 'boolean' } },
} as const;

const section = (over: Partial<SettingsSection>): SettingsSection => ({
  name: 'ninja',
  schema: BOOLEAN_ENABLED,
  value: { enabled: true },
  restartNeeded: true,
  ...over,
});

describe('switchOf', () => {
  it('a ninja section with a boolean enabled answers a switch reading value.enabled, a bank section with none answers no switch, a non-object value answers none, and a stored state unlike the row enabled answers pending', () => {
    expect(switchOf(section({}), row({ enabled: true }))).toEqual({ on: true, pending: false });
    expect(
      switchOf(section({ value: { enabled: false, every: 5 } }), row({ enabled: false })),
    ).toEqual({
      on: false,
      pending: false,
    });

    const bank = section({
      name: 'bank',
      schema: { type: 'object', properties: { background: { type: 'object' } } },
      value: { background: { enabled: true } },
    });
    expect(switchOf(bank, row({ enabled: true }))).toBeNull();
    expect(switchOf(section({ schema: null }), row({ enabled: true }))).toBeNull();
    expect(
      switchOf(
        section({ schema: { properties: { enabled: { type: 'string' } } } }),
        row({ enabled: true }),
      ),
    ).toBeNull();
    expect(switchOf(undefined, row({ enabled: true }))).toBeNull();

    expect(switchOf(section({ value: 'on' }), row({ enabled: true }))).toBeNull();
    expect(switchOf(section({ value: null }), row({ enabled: true }))).toBeNull();
    expect(switchOf(section({ value: [true] }), row({ enabled: true }))).toBeNull();

    expect(switchOf(section({ value: {} }), row({ enabled: false }))).toEqual({
      on: false,
      pending: false,
    });
    expect(switchOf(section({ value: { enabled: 'yes' } }), row({ enabled: true }))).toEqual({
      on: true,
      pending: false,
    });

    expect(switchOf(section({ value: { enabled: false } }), row({ enabled: true }))).toEqual({
      on: false,
      pending: true,
    });
  });

  it("a PoE1 row reads poe1Enabled where the section has one, else the module's one enabled, and a job its section never turns off has no switch", () => {
    const both = section({ schema: BOTH_GAMES, value: { enabled: true, poe1Enabled: false } });
    const off = row({ enabled: false });
    expect(switchOf(both, { ...off, game: 'poe1' })).toEqual({ on: false, pending: false });
    expect(switchOf(both, { ...off, game: 'poe2' })).toEqual({ on: true, pending: true });
    expect(switchOf(section({}), { ...off, game: 'poe1' })).toEqual({ on: true, pending: true });

    const poe1Alone = section({
      name: 'stash',
      schema: { properties: { poe1Enabled: { type: 'boolean' } } },
      value: { poe1Enabled: true },
    });
    const on = row({ enabled: true });
    expect(switchOf(poe1Alone, { ...on, name: 'stash-watch-poe1', game: 'poe1' })).toEqual({
      on: true,
      pending: false,
    });
    expect(switchOf(poe1Alone, on)).toBeNull();
    expect(switchOf(poe1Alone, { ...on, name: 'stash-prune-poe1', game: 'poe1' })).toBeNull();
  });

  it("switchNote names the row's missing league where its job needs one, else the restart, and nothing when the stored state runs", () => {
    const trade = (value: object) => section({ name: 'trade', schema: null, value });
    const none = trade({ poe1League: '', poe2League: 'Standard' });
    const sales = { ...row({ enabled: false }), name: 'sales-watch-poe1', game: 'poe1' } as const;
    const restart = 'applies after the daemon restarts';
    const wants = { on: true, pending: true } as const;

    expect(switchNote(wants, sales, none)).toBe('no PoE1 league is set');
    expect(switchNote(wants, sales, trade({}))).toBe('no PoE1 league is set');
    expect(switchNote(wants, sales, trade({ poe1League: 'Covens' }))).toBe(restart);
    expect(switchNote(wants, { ...sales, game: 'poe2' }, none)).toBe(restart);
    expect(switchNote(wants, { ...sales, name: 'backup-poe1' }, none)).toBe(restart);
    expect(switchNote(wants, sales, undefined)).toBe(restart);
    expect(switchNote({ on: false, pending: true }, sales, none)).toBe(restart);
    expect(switchNote({ on: false, pending: false }, sales, none)).toBeNull();
  });

  it("switchBody keeps every other member as stored and sets the row's own one", () => {
    const poe2 = row({ enabled: true });
    const backup = section({ value: { enabled: true, dir: 'D:\\backup' } });
    expect(switchBody(backup, poe2, { on: false })).toEqual({ enabled: false, dir: 'D:\\backup' });
    expect(switchBody(section({ value: {} }), poe2, { on: true })).toEqual({ enabled: true });

    const both = section({ schema: BOTH_GAMES, value: { enabled: true, poe1Enabled: false } });
    expect(switchBody(both, { ...poe2, game: 'poe1' }, { on: true })).toEqual({
      enabled: true,
      poe1Enabled: true,
    });
    expect(switchBody(both, poe2, { on: false })).toEqual({ enabled: false, poe1Enabled: false });
  });
});
