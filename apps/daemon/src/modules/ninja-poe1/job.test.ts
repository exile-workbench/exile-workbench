// @layer unit. S23 R25, AC20: the ninja-poe1 window on a hand-set clock: sends at 0 and 1800000 ms with PoE1 running and
// not between, none with PoE2 running and no ask, none with no PoE1 league, each send one background ninja grant.
import { describe, expect, it } from 'vitest';
import { densePath } from './job.ts';
import { WALL_MS, denseOf, leagueOf, ok, rig } from './ninja-poe1.testkit.ts';

const DENSE = denseOf();
const LEAGUE = leagueOf();

describe('ninja-poe1 window', () => {
  it('presence poe1 sends at 0 and 1800000 ms and not between, presence poe2 with no ask none, no PoE1 league none, and each send is one ninja grant at priority background', async () => {
    const running = rig({ answers: [ok(DENSE)], game: 'poe1' });
    const outcomes = [];
    for (const at of [0, 1, 1_799_999, 1_800_000, 1_800_001]) {
      outcomes.push(await running.run(at));
    }
    expect(outcomes).toEqual(['changed', 'unchanged', 'unchanged', 'changed', 'unchanged']);
    expect(running.sent.map((r) => r.path)).toEqual([densePath(LEAGUE), densePath(LEAGUE)]);
    expect(running.grants).toEqual([
      { identity: 'own', family: 'ninja', priority: 'background', origin: 'ninja-poe1' },
      { identity: 'own', family: 'ninja', priority: 'background', origin: 'ninja-poe1' },
    ]);

    const poe2 = rig({ answers: [ok(DENSE)], game: 'poe2' });
    await poe2.run(0);
    await poe2.run(1_800_000);
    expect([poe2.sent.length, poe2.grants.length]).toEqual([0, 0]);

    const noLeague = rig({ answers: [ok(DENSE)], game: 'poe1', league: null });
    await noLeague.run(0);
    expect([noLeague.sent.length, noLeague.grants.length]).toEqual([0, 0]);
  });

  it('an ask with no fresh pass downloads once with PoE1 closed, and the stored pass clears the mark', async () => {
    const asked = rig({ answers: [ok(DENSE)], game: null });
    expect(asked.ask(0)).toBeNull();
    expect(await asked.run(0)).toBe('changed');
    expect(await asked.run(1_800_000)).toBe('unchanged');
    expect(asked.sent).toHaveLength(1);
  });
});

describe("ninja-poe1 ask's mark (S23 R25)", () => {
  it('an ask with no stored pass answers none, and the next tick with presence poe2 sends one dense request on one background ninja grant', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    expect(r.ask(0)).toBeNull();
    expect(await r.run(60_000)).toBe('changed');
    expect(r.sent.map((s) => s.path)).toEqual([densePath(LEAGUE)]);
    expect(r.grants).toEqual([
      { identity: 'own', family: 'ninja', priority: 'background', origin: 'ninja-poe1' },
    ]);
  });

  it('an ask with a pass younger than 1800000 ms is served from it and sends nothing', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    await r.storeAt(0);
    expect(r.ask(1_799_999)?.ts).toBe(WALL_MS);
    expect(await r.run(1_799_999)).toBe('unchanged');
    expect(await r.run(3_600_000)).toBe('unchanged');
    expect(r.sent).toHaveLength(0);
  });

  it('a pass exactly 1800000 ms old is no longer younger than the window: the ask marks it and the next tick sends one', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    await r.storeAt(0);
    expect(r.ask(1_800_000)?.ts).toBe(WALL_MS);
    expect(await r.run(1_800_000)).toBe('changed');
    expect(r.sent).toHaveLength(1);
  });

  it('an ask with a pass older than the window is served from it, and the next due tick sends one', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    await r.storeAt(0);
    expect(r.ask(1_800_001)?.ts).toBe(WALL_MS);
    expect(await r.run(1_860_000)).toBe('changed');
    expect(r.sent).toHaveLength(1);
  });

  it('two asks inside one window cause one send, not two', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    expect([r.ask(0), r.ask(1)]).toEqual([null, null]);
    expect(await r.run(60_000)).toBe('changed');
    expect(r.ask(120_000)?.ts).toBe(WALL_MS + 60_000);
    expect(await r.run(180_000)).toBe('unchanged');
    expect(await r.run(1_860_000)).toBe('unchanged');
    expect(r.sent).toHaveLength(1);
  });

  it('a status read of the stored pass never marks it, and with no PoE1 league an ask sends nothing', async () => {
    const status = rig({ answers: [ok(DENSE)], game: 'poe2' });
    expect(status.passes.latest(LEAGUE)).toBeNull();
    expect(await status.run(60_000)).toBe('unchanged');
    expect(status.sent).toHaveLength(0);

    const noLeague = rig({ answers: [ok(DENSE)], game: 'poe2', league: null });
    noLeague.ask(0);
    expect(await noLeague.run(60_000)).toBe('unchanged');
    expect([noLeague.sent.length, noLeague.grants.length]).toEqual([0, 0]);
  });
});
