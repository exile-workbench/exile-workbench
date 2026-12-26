// @layer module. S48 R25, R26, R27, D-S48-13 / AC20, AC21, AC22: a plugin acquires and observes on its own declared families and identities only, never unpaced, and reads the held league list.
import type { PluginAcquireOptions } from '@exile-workbench/plugin-api';
import type { BankRequest, FamilyKey, Grant, ObserveInput } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import type { PluginContextParts } from './plugin-context.ts';
import { CONTEXT_CLOSED } from './plugin-context-guard.ts';
import { HELD_IDENTITY, world } from './plugin-context.testing.ts';

const window = { rule: '', max: 2, periodMs: 10_000, timeoutMs: 1000 } as const;
const signal = new AbortController().signal;

const banked = (given: Partial<Pick<PluginContextParts, 'families'>> = {}) => {
  const asked: BankRequest[] = [];
  const seen: ObserveInput[] = [];
  const restored: FamilyKey[] = [];
  const bank = {
    acquire: async (req: BankRequest) => {
      asked.push(req);
      return Promise.resolve<Grant>({ kind: 'granted' });
    },
    observe: (o: ObserveInput) => {
      seen.push(o);
      return { observed: true, burned: 0 };
    },
    accessRestored: (key: FamilyKey) => {
      restored.push(key);
    },
  };
  const made = world({ ...given, bank: () => bank });
  return { ...made, asked, seen, restored };
};

describe('R25, R26: acquire and observe on the own families only (AC20, AC21)', () => {
  it('a declared family is acquired as plugin.<plugin>.<name> at background on own by default, or on a held identity', async () => {
    const { issued, asked } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    issued.endWindow();

    const first = await issued.ctx.trade.acquire?.('feed', signal);
    const second = await issued.ctx.trade.acquire?.('feed', signal, { identity: HELD_IDENTITY });

    expect([first, second]).toEqual([{ kind: 'granted' }, { kind: 'granted' }]);
    expect(asked).toEqual([
      {
        identity: 'own',
        family: 'plugin.acme.feed',
        priority: 'background',
        origin: 'plugin.acme',
      },
      {
        identity: HELD_IDENTITY,
        family: 'plugin.acme.feed',
        priority: 'background',
        origin: 'plugin.acme',
      },
    ]);
  });

  it('review W1: a priority other than background, or an unknown option, is refused on acquire and observe and the bank is never reached', async () => {
    const { issued, asked, seen } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    const answer = { family: 'feed', status: 200, headers: {} };
    // A plugin is plain JS at runtime: the type no longer has `priority`, the daemon still sees what it passes.
    const smuggled = (extra: Readonly<Record<string, unknown>>): PluginAcquireOptions => {
      const raw = { identity: 'own', ...extra };
      return raw;
    };

    for (const priority of ['click', 'agent', 'bogus']) {
      await expect(
        issued.ctx.trade.acquire?.('feed', signal, smuggled({ priority })),
      ).rejects.toThrow(`trade acquire: priority ${priority} refused: background only`);
      expect(() => issued.ctx.trade.observe?.({ ...answer, ...smuggled({ priority }) })).toThrow(
        `trade observe: priority ${priority} refused: background only`,
      );
    }
    await expect(
      issued.ctx.trade.acquire?.('feed', signal, smuggled({ extra: 1 })),
    ).rejects.toThrow('trade acquire: options refused');
    await expect(
      issued.ctx.trade.acquire?.('feed', signal, smuggled({ priority: 'background' })),
    ).resolves.toEqual({ kind: 'granted' });

    expect([asked.length, seen]).toEqual([1, []]);
  });

  it('a built-in family, another plugin family, an undeclared name or an identity not held is refused and the bank is not asked', async () => {
    const { issued, asked, families } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    expect(families.declare('plugin.other.feed', window)).toBeNull();

    for (const family of ['search', 'cdn', 'plugin.other.feed', 'other.feed', 'nope']) {
      await expect(issued.ctx.trade.acquire?.(family, signal)).rejects.toThrow(
        `trade acquire: family ${family} not declared by this plugin`,
      );
    }
    await expect(issued.ctx.trade.acquire?.('feed', signal, { identity: 'b-2' })).rejects.toThrow(
      'trade acquire: identity b-2 not held by this plugin',
    );

    expect(asked).toEqual([]);
  });

  it('a failed or switched-off plugin is refused and the bank is not asked', async () => {
    const failedOne = banked();
    failedOne.issued.ctx.trade.family({ name: 'feed', window });
    failedOne.issued.ctx.status.fail(new Error('gave up'));
    const offOne = banked();
    offOne.issued.ctx.trade.family({ name: 'feed', window });
    offOne.issued.switchOff();

    await expect(failedOne.issued.ctx.trade.acquire?.('feed', signal)).rejects.toThrow(
      'trade acquire: the plugin failed or is off',
    );
    await expect(offOne.issued.ctx.trade.acquire?.('feed', signal)).rejects.toThrow(CONTEXT_CLOSED);
    expect(() =>
      offOne.issued.ctx.trade.observe?.({ family: 'feed', status: 200, headers: {} }),
    ).toThrow(CONTEXT_CLOSED);
    expect([...failedOne.asked, ...offOne.asked, ...offOne.seen]).toEqual([]);
  });

  it('with no family table the acquire throws a named error, never unpaced; with no bank it answers stopped', async () => {
    const { issued, asked } = banked({ families: null });
    const noBank = world();
    noBank.issued.ctx.trade.family({ name: 'feed', window });

    await expect(issued.ctx.trade.acquire?.('feed', signal)).rejects.toThrow(
      'trade acquire: no bank family table',
    );
    expect(asked).toEqual([]);
    await expect(noBank.issued.ctx.trade.acquire?.('feed', signal)).resolves.toEqual({
      kind: 'stopped',
    });
  });

  it('observe hands the bank an own answer with the acquire origin and priority, and refuses a family or identity not owned', () => {
    const { issued, seen } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    const answer = { status: 200, headers: { 'x-rate-limit-rules': 'ip' } };
    const own = { spender: 'own', origin: 'plugin.acme', family: 'plugin.acme.feed' };

    issued.ctx.trade.observe?.({ family: 'feed', ...answer });
    issued.ctx.trade.observe?.({ family: 'feed', identity: HELD_IDENTITY, ...answer });
    expect(() => issued.ctx.trade.observe?.({ family: 'search', ...answer })).toThrow(
      'trade observe: family search not declared by this plugin',
    );
    expect(() =>
      issued.ctx.trade.observe?.({ family: 'feed', identity: 'own2', ...answer }),
    ).toThrow('trade observe: identity own2 not held by this plugin');

    expect(seen).toEqual([
      { ...own, identity: 'own', priority: 'background', ...answer },
      { ...own, identity: HELD_IDENTITY, priority: 'background', ...answer },
    ]);
  });
});

describe('R44: a person restored access to a family', () => {
  it('a plugin says it of its own family, on own by default or on a held identity, and the bank is told that key alone', () => {
    const { issued, restored } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    issued.endWindow();
    const key = { family: 'plugin.acme.feed', origin: 'plugin.acme' };

    issued.ctx.trade.accessRestored?.('feed');
    issued.ctx.trade.accessRestored?.('feed', { identity: HELD_IDENTITY });

    expect(restored).toEqual([
      { ...key, identity: 'own' },
      { ...key, identity: HELD_IDENTITY },
    ]);
  });

  it("another plugin's family, a built-in one, an unknown one and an identity not held are refused by name, and a failed or switched-off plugin says nothing", () => {
    const { issued, restored, families } = banked();
    issued.ctx.trade.family({ name: 'feed', window });
    expect(families.declare('plugin.other.feed', window)).toBeNull();

    for (const family of ['plugin.other.feed', 'other.feed', 'search', 'nope']) {
      expect(() => issued.ctx.trade.accessRestored?.(family)).toThrow(
        `trade accessRestored: family ${family} not declared by this plugin`,
      );
    }
    expect(() => issued.ctx.trade.accessRestored?.('feed', { identity: 'own2' })).toThrow(
      'trade accessRestored: identity own2 not held by this plugin',
    );
    issued.ctx.status.fail(new Error('gave up'));
    expect(() => issued.ctx.trade.accessRestored?.('feed')).toThrow(
      'trade accessRestored: the plugin failed or is off',
    );
    issued.switchOff();
    expect(() => issued.ctx.trade.accessRestored?.('feed')).toThrow(CONTEXT_CLOSED);

    expect(restored).toEqual([]);
  });

  it('with no bank registered it does nothing', () => {
    const { issued } = world();
    issued.ctx.trade.family({ name: 'feed', window });
    expect(issued.ctx.trade.accessRestored?.('feed')).toBeUndefined();
  });
});

describe('review W2: a queued grant never reaches a plugin switched off or failed', () => {
  // The bank holds the acquire until its signal aborts, as a queued job is withdrawn (S2 R24).
  const holding = () => {
    const signals: AbortSignal[] = [];
    const bank = {
      acquire: async (_req: BankRequest, held: AbortSignal) => {
        signals.push(held);
        return new Promise<Grant>((resolve) => {
          held.addEventListener('abort', () => {
            resolve({ kind: 'stopped' });
          });
        });
      },
      observe: () => ({ observed: true, burned: 0 }),
      accessRestored: () => undefined,
    };
    return { signals, made: world({ bank: () => bank }) };
  };

  it('switch-off and fail each abort the signal the bank holds; the caller signal still reaches it', async () => {
    const off = holding();
    const failed = holding();
    const caller = new AbortController();
    for (const { made } of [off, failed]) {
      made.issued.ctx.trade.family({ name: 'feed', window });
    }
    const offGrant = off.made.issued.ctx.trade.acquire?.('feed', caller.signal);
    const failedGrant = failed.made.issued.ctx.trade.acquire?.('feed', signal);
    await Promise.resolve();
    expect([off.signals[0]?.aborted, failed.signals[0]?.aborted]).toEqual([false, false]);

    off.made.issued.switchOff();
    failed.made.issued.ctx.status.fail(new Error('gave up'));
    expect([off.signals[0]?.aborted, failed.signals[0]?.aborted]).toEqual([true, true]);

    await expect(offGrant).resolves.toEqual({ kind: 'stopped' });
    await expect(failedGrant).resolves.toEqual({ kind: 'stopped' });
    const third = holding();
    third.made.issued.ctx.trade.family({ name: 'feed', window });
    const thirdGrant = third.made.issued.ctx.trade.acquire?.('feed', caller.signal);
    await Promise.resolve();
    caller.abort();
    await expect(thirdGrant).resolves.toEqual({ kind: 'stopped' });
  });
});

describe('R27: the held league list (AC22)', () => {
  it('leagues answers the held list of the game and refuses once switched off', () => {
    const held = {
      configured: 'Mercenaries',
      listed: true,
      readAtMs: 5,
      leagues: [{ name: 'Mercenaries', startAt: '2026-10-31T19:00:00Z', endAt: null }],
    };
    const { issued } = world({ leagues: (game) => (game === 'poe1' ? held : null) });

    expect([issued.ctx.leagues?.('poe1'), issued.ctx.leagues?.('poe2')]).toEqual([held, null]);
    issued.switchOff();
    expect(() => issued.ctx.leagues?.('poe1')).toThrow(CONTEXT_CLOSED);
  });
});
