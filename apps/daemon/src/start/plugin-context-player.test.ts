// @layer unit. `ctx.agent.player`: a plugin's read of a met player behind the daemon's checks, and what is left of it when the plugin breaks.
import type { MetPlayer, PlayerAsk } from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import type { ReadPlayer } from '../define-module.ts';
import { world } from './plugin-context.testing.ts';

const ASK = { game: 'poe2', account: 'A-0001', name: 'B' } as const satisfies PlayerAsk;
const HELD = {
  ...{ state: 'held', league: 'Standard', code: 'eNpCODE', takenAtMs: 5, changedAtMs: null },
} as const satisfies MetPlayer;

const withPlayers = () => {
  const added: ReadPlayer[] = [];
  const add = (read: ReadPlayer): string | null => {
    added.push(read);
    return null;
  };
  const players = { add, read: () => ({ ok: true, value: null }) as const };
  return { ...world({ players: () => players }), read: () => added.at(-1)?.(ASK) };
};

describe('the read of a met player', () => {
  it('gives the answer of the plugin, and nothing once the plugin is switched off', () => {
    const t = withPlayers();
    const asked: PlayerAsk[] = [];
    t.issued.ctx.agent.player?.((ask) => {
      asked.push(ask);
      return HELD;
    });
    expect(t.read()).toEqual({ ok: true, value: HELD });
    expect(asked).toEqual([ASK]);
    t.issued.switchOff();
    expect(t.read()).toEqual({ ok: true, value: null });
    expect(asked).toHaveLength(1);
  });

  it('that throws or answers another shape is a store not read, logged with its name', () => {
    const t = withPlayers();
    const answers: readonly (() => MetPlayer)[] = [
      () => {
        throw new Error('disk');
      },
      () => ({ ...HELD, takenAtMs: Number.NaN }),
    ];
    for (const [at, answer] of answers.entries()) {
      t.issued.ctx.agent.player?.(answer);
      expect(t.read()).toEqual({
        ...{ ok: false, error: 'the acme plugin failed, the daemon logged why' },
      });
      expect(t.named('plugin.player-unread')).toHaveLength(at + 1);
    }
  });

  it('is refused after the register window and with no pob module', () => {
    const late = withPlayers();
    late.issued.endWindow();
    expect(() => late.issued.ctx.agent.player?.(() => HELD)).toThrow(
      'agent player: after the register window',
    );
    expect(() => world().issued.ctx.agent.player?.(() => HELD)).toThrow(
      'agent player: no pob module',
    );
  });
});
