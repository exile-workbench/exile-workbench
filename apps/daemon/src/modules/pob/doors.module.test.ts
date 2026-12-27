// @layer module. The pob module with the agent module off, and each refusal of its doors as the commands read it.
import { bench } from '@exile-workbench/pob/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Peers, ReadPlayer } from '../../define-module.ts';
import { createDoors } from './doors.ts';
import { createPlayers } from './players.ts';
import { doorsWith, pobRigs } from './pob.testkit.ts';

const rigs = pobRigs();
afterEach(rigs.stopAll);

const DoneSchema = z.object({ ok: z.literal(true), text: z.string(), data: z.unknown() });
const FILE = 'C:\\Builds\\mine.xml';
const buildText = (tag: string): string =>
  `<PathOfBuilding2><Build targetVersion="0_1" tag="${tag}"/></PathOfBuilding2>`;

const nobodyLeaves = (): AbortSignal => new AbortController().signal;

describe('the agent module off', () => {
  it('answers off for the forms that need it and serves the rest', async () => {
    const t = bench({ doors: createDoors({}) });
    t.disk.files.set(FILE, { text: buildText('file'), modifiedAtMs: 1 });
    const { run } = await rigs.start({ real: t.pob });

    const asks = [
      ['load', { link: 'https://pobb.in/abc' }],
      ['load', { ladder: 'Account/Name', game: 'poe2' }],
      ['characters', { game: 'poe2' }],
    ] as const;
    for (const [command, args] of asks) {
      expect((await run(command, args)).body, command).toMatchObject({ ok: false, code: 'off' });
    }

    const served = async (command: string, args: object) =>
      DoneSchema.parse((await run(command, args)).body);
    const idOf = (text: string): string => /b[0-9a-f]{12}/u.exec(text)?.[0] ?? '';
    const id = idOf((await served('load', { file: FILE })).text);
    const other = idOf((await served('load', { xml: buildText('other') })).text);
    expect((await served('compare', { build_id: id, other_build_id: other })).text).toContain(id);
    expect((await served('defence', { build_id: id })).text).toContain('max hit');
    expect((await served('save', { build_id: id, name: 'kept' })).text).toContain(
      `Saved build ${id} to `,
    );
  });
});

describe('a door that refuses', () => {
  it('gives the words and the wait of its route, and off when the part behind it is not there', async () => {
    const busy = { kind: 'agent-cap', retryAfterSec: 60 } as const;
    const gone = { kind: 'not-served', path: '/v1/agent/characters', peer: 'trade' } as const;
    const body = { ok: false, error: 'no row of that league' } as const;
    const peers = {
      agentDoors: doorsWith({
        character: async () => Promise.resolve({ ok: false, failure: busy }),
        characters: async () => Promise.resolve({ ok: false, failure: gone }),
        ladder: async () =>
          Promise.resolve({ ok: false, answer: { status: 404, headers: {}, body } }),
      }),
    };
    const doors = createDoors(peers);

    expect(await doors.character({ game: 'poe2', name: 'A' }, nobodyLeaves())).toEqual({
      ...{ ok: false, code: 'daemon-refused', message: 'agent cap', retryAfterS: 60 },
    });
    expect(await doors.characters({ game: 'poe2' }, nobodyLeaves())).toEqual({
      ...{ ok: false, code: 'off' },
      message: '/v1/agent/characters is not served: trade is off',
    });
    const ladder = { game: 'poe2', limit: 1, offset: 0, includePob: true } as const;
    expect(await doors.ladder(ladder, nobodyLeaves())).toEqual({
      ...{ ok: false, code: 'daemon-refused', message: 'no row of that league' },
    });
  });

  it('gives a met player, nobody without a store, and the reason of one that broke', async () => {
    const ask = { game: 'poe2', account: 'A-0001', name: 'B' } as const;
    const players = createPlayers();
    const doors = createDoors({ players });
    expect(await createDoors({}).player(ask, nobodyLeaves())).toEqual({ ok: true, player: null });
    expect(await doors.player(ask, nobodyLeaves())).toEqual({ ok: true, player: null });

    const unknown = { state: 'unknown', names: [] } as const;
    const read: ReadPlayer = ({ name }) =>
      name === 'B' ? { ok: true, value: unknown } : { ok: false, error: 'it broke' };
    expect(players.add(read)).toBeNull();
    expect(players.add(read)).toBe('another plugin has the met players');
    expect(await doors.player(ask, nobodyLeaves())).toEqual({ ok: true, player: unknown });
    expect(await doors.player({ ...ask, name: 'C' }, nobodyLeaves())).toEqual({
      ...{ ok: false, code: 'daemon-refused', message: 'it broke' },
    });
  });

  it('is asked when the agent module came after this one', async () => {
    const peers: { agentDoors?: NonNullable<Peers['agentDoors']> } = {};
    const doors = createDoors(peers);
    const ask = { link: 'https://pobb.in/abc' } as const;
    expect(await doors.buildSite(ask, nobodyLeaves())).toMatchObject({ code: 'off' });

    const refusal = { ok: false, code: 'link-unknown', message: 'no such site' } as const;
    peers.agentDoors = doorsWith({ buildSite: async () => Promise.resolve(refusal) });
    expect(await doors.buildSite(ask, nobodyLeaves())).toEqual(refusal);
  });
});
