// @layer module. S16 R38, R39 (amendment of 09.12.2026), AC39-AC42: the league switch through the daemon's server and
// its guards over the in-memory settings writer (S16 Task 3's), the league list the recorded one, no site.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJson,
  parseJsonText,
  Trade2LeaguesAnswerSchema,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createBus } from '../../bus.ts';
import type { SettingsFile } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { MODULES } from '../../modules.ts';
import { testSettingsFile } from '../../settings-file.testing.ts';
import { settingsSchemasOf } from '../../start/store.ts';
import { liveTradeReadsOf } from '../../start/trade.ts';
import { registerLeagueRoutes } from './league-routes.ts';
import { createLeagueWatch, type ListRead } from './league-watch.ts';

const PORT = 17864;
const TOKEN = 'c4'.repeat(32);
const HOST = `127.0.0.1:${String(PORT)}`;
// The recorded PoE2 list (`apps/overlay/src/main/launcher/fixtures/leagues-r1.json`) with the release's league first (synthetic).
const POE2_LIST = [
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'SSF Conquerors of Wraeclast',
  'Solo Self-Found',
  'Forbidden Rites',
  'HC Forbidden Rites',
  'Standard',
  'Hardcore',
] as const;
const TRADE = {
  contact: 'owner@example.com',
  poe2League: 'Forbidden Rites',
  poe1League: 'Mercenaries',
  ownAccounts: ['Exile#1234'],
} as const;
const NEW = JSON.stringify({ game: 'poe2', league: 'Conquerors of Wraeclast' });

/** The site's PoE2 list on 09.12.2026: Standard and Hardcore only (fixtures/PROVENANCE.md). */
const ENDED = (() => {
  const parsed = parseJson(
    readFixture('apps/daemon/src/modules/settings/fixtures/trade2-leagues-2026-12-09.json'),
    Trade2LeaguesAnswerSchema,
    'Trade2LeaguesAnswer',
  );
  if (!parsed.ok) {
    throw new Error('the recorded list does not parse');
  }
  return parsed.value.result.map((league) => league.id);
})();

const listed = (ids: readonly string[]): Result<ListRead, string> => ({
  ok: true,
  value: { ids, ageMs: 0, error: null },
});

/** A JSON text as its value (the contracts helper), the text itself when it is no JSON. */
const bodyOf = (res: LightMyRequestResponse): unknown => {
  const parsed = parseJsonText(res.body);
  return parsed.ok ? parsed.value : res.body;
};

type Rig = {
  readonly app: FastifyInstance;
  /** The writer's calls and the bus frames, in the order they happened. */
  readonly events: readonly string[];
  readonly file: SettingsFile;
  readonly leagueOf: (game: Game) => string | null;
  readonly refuseNextWrite: () => void;
  /** Every read the watch made, `<game> <mode>`. */
  readonly reads: readonly string[];
};

type RigOptions = {
  readonly listKnown: boolean;
  /** PoE2's list at register; absent = POE2_LIST. */
  readonly poe2?: readonly string[];
  /** The answers of PoE2's switch-mode reads, in order. */
  readonly rereads?: Result<ListRead, string>[];
};

type Send = {
  readonly path?: string;
  readonly body: string;
  readonly token?: string | null;
  readonly type?: string;
  readonly origin?: string;
  readonly host?: string;
};

const send = async (app: FastifyInstance, s: Send): Promise<LightMyRequestResponse> =>
  app.inject({
    method: 'POST',
    url: s.path ?? '/leagues/switch',
    headers: {
      host: s.host ?? HOST,
      'content-type': s.type ?? 'application/json',
      ...(s.token === null ? {} : { 'x-apt-token': s.token ?? TOKEN }),
      ...(s.origin === undefined ? {} : { origin: s.origin }),
    },
    payload: s.body,
  });

describe('POST /leagues/switch and /leagues/dismiss', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
      await close();
    }
  });

  const rigOf = async (options: RigOptions): Promise<Rig> => {
    const memory = testSettingsFile({ v: 1, trade: TRADE }, settingsSchemasOf(MODULES));
    const events: string[] = [];
    const refuse = { next: false };
    const file: SettingsFile = {
      read: memory.read,
      schemas: memory.schemas,
      update: async (section, next) => {
        if (refuse.next) {
          refuse.next = false;
          return { ok: false, error: { code: 'store.write', detail: 'disk full (test)' } };
        }
        events.push(`written ${section}`);
        return memory.update(section, next);
      },
    };
    const reads = liveTradeReadsOf(() => file.read()['trade']);
    const made: string[] = [];
    const mono = { now: 0 };
    const rereads = [...(options.rereads ?? [])];
    const lists: Record<Game, readonly string[]> = {
      poe2: options.poe2 ?? POE2_LIST,
      poe1: ['Mercenaries'],
    };
    const atRegister = (game: Game): Result<ListRead, string> =>
      options.listKnown ? listed(lists[game]) : { ok: false, error: 'refused: budget' };
    const watch = createLeagueWatch({
      readList: async (game, mode) => {
        made.push(`${game} ${mode}`);
        const reread = mode === 'switch' ? rereads.shift() : undefined;
        return Promise.resolve(reread ?? atRegister(game));
      },
      configured: reads.leagueOf,
      wallMs: () => 1_800_000_000_000,
      monoMs: () => mono.now,
      dismissed: { get: () => null, put: async () => Promise.resolve() },
    });
    await watch.refresh();
    // A click a minute after the register read: past the forced read's 30 s gap.
    mono.now = 60_000;
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    closers.push(async () => app.close());
    const bus = createBus({
      nowMs: () => 0,
      log: { warn: () => undefined, info: () => undefined },
    }).contextFor('settings');
    bus.subscribe((frame) => {
      if (frame.type === 'event') {
        events.push(`${frame.kind} ${JSON.stringify(frame.data)}`);
      }
    });
    await registerLeagueRoutes(app, {
      file,
      watch,
      leagueOf: reads.leagueOf,
      publish: bus.publish,
    });
    await app.ready();
    return {
      app,
      events,
      file,
      leagueOf: reads.leagueOf,
      refuseNextWrite: () => {
        refuse.next = true;
      },
      reads: made,
    };
  };

  it('AC39: no token, a web page Origin, a wrong Host, an unlisted league, text/plain and a bad body are refused, nothing written', async () => {
    const rig = await rigOf({ listKnown: true });
    const before = rig.file.read();
    const answers = [
      (await send(rig.app, { body: NEW, token: null })).statusCode,
      (await send(rig.app, { body: NEW, origin: 'http://evil.example' })).statusCode,
      (await send(rig.app, { body: NEW, host: 'evil.example:17864' })).statusCode,
      (await send(rig.app, { body: JSON.stringify({ game: 'poe2', league: 'Made Up League' }) }))
        .statusCode,
      (await send(rig.app, { body: NEW, type: 'text/plain' })).statusCode,
      (await send(rig.app, { body: JSON.stringify({ game: 'poe3', league: 'x' }) })).statusCode,
      (
        await send(rig.app, {
          body: JSON.stringify({ game: 'poe2', league: 'Conquerors of Wraeclast', x: 1 }),
        })
      ).statusCode,
      (await send(rig.app, { path: '/leagues/dismiss', body: NEW, token: null })).statusCode,
      // Review C1: listed, but SSF: the trade site holds no listings there.
      (
        await send(rig.app, {
          body: JSON.stringify({ game: 'poe2', league: 'SSF Conquerors of Wraeclast' }),
        })
      ).statusCode,
      (await send(rig.app, { body: JSON.stringify({ game: 'poe2', league: 'Solo Self-Found' }) }))
        .statusCode,
    ];

    expect(answers).toEqual([401, 403, 421, 400, 415, 400, 400, 401, 400, 400]);
    expect(rig.file.read()).toBe(before);
    expect(rig.leagueOf('poe2')).toBe('Forbidden Rites');
    expect(rig.events).toEqual([]);
  });

  it('AC39: with the list unknown a switch is refused 409 and nothing is written', async () => {
    const rig = await rigOf({ listKnown: false });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      409,
      {
        code: 'conflict',
        message: 'the league list is unknown, nothing was changed',
        details: { game: 'poe2', read: 'refused: budget' },
      },
    ]);
    expect(rig.events).toEqual([]);
  });

  it('AC40: a listed league applies with no restart, settings.changed trade follows the write, every other trade member is unchanged', async () => {
    const rig = await rigOf({ listKnown: true });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      200,
      { ok: true, game: 'poe2', league: 'Conquerors of Wraeclast' },
    ]);
    expect(rig.leagueOf('poe2')).toBe('Conquerors of Wraeclast');
    expect(rig.events).toEqual(['written trade', 'settings.changed {"section":"trade"}']);
    expect(rig.file.read()['trade']).toEqual({ ...TRADE, poe2League: 'Conquerors of Wraeclast' });
  });

  it('PoE2 1.0 (S16 A15): the Early Access league, a multi-word name off the notice, can be switched to by name', async () => {
    const parsed = parseJson(
      readFixture('apps/daemon/src/modules/settings/fixtures/trade2-leagues-ea-release.json'),
      Trade2LeaguesAnswerSchema,
      'Trade2LeaguesAnswer',
    );
    if (!parsed.ok) {
      throw new Error('the Early Access release list does not parse');
    }
    const rig = await rigOf({ listKnown: true, poe2: parsed.value.result.map((l) => l.id) });
    const res = await send(rig.app, {
      body: JSON.stringify({ game: 'poe2', league: 'Early Access Standard' }),
    });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      200,
      { ok: true, game: 'poe2', league: 'Early Access Standard' },
    ]);
    expect(rig.leagueOf('poe2')).toBe('Early Access Standard');
  });

  it('AC40: two switches at once run in call order, the second is the league configured at the end', async () => {
    const rig = await rigOf({ listKnown: true });
    const [first, second] = await Promise.all([
      send(rig.app, { body: NEW }),
      send(rig.app, { body: JSON.stringify({ game: 'poe2', league: 'Standard' }) }),
    ]);

    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(rig.leagueOf('poe2')).toBe('Standard');
  });

  it('AC41: a store refusal answers 500 and the old league stays configured, no settings.changed', async () => {
    const rig = await rigOf({ listKnown: true });
    rig.refuseNextWrite();
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      500,
      {
        code: 'internal_error',
        message: 'the settings file was not written',
        details: { code: 'store.write' },
      },
    ]);
    expect(rig.leagueOf('poe2')).toBe('Forbidden Rites');
    expect(rig.events).toEqual([]);
  });

  it('R38 (amendment of 10.12.2026): a league off the held list forces one switch-mode read; listed now, it switches', async () => {
    const rig = await rigOf({ listKnown: true, poe2: ENDED, rereads: [listed(POE2_LIST)] });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      200,
      { ok: true, game: 'poe2', league: 'Conquerors of Wraeclast' },
    ]);
    expect(rig.leagueOf('poe2')).toBe('Conquerors of Wraeclast');
    expect(rig.reads).toEqual(['poe1 watch', 'poe2 watch', 'poe2 switch']);
  });

  it('R38 (amendment of 10.12.2026): still absent after the forced read: 400, nothing written', async () => {
    const rig = await rigOf({ listKnown: true, poe2: ENDED, rereads: [listed(ENDED)] });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      400,
      {
        code: 'bad_request',
        message: 'the league is not on the trade site list',
        details: { game: 'poe2', league: 'Conquerors of Wraeclast' },
      },
    ]);
    expect(rig.reads).toEqual(['poe1 watch', 'poe2 watch', 'poe2 switch']);
    expect(rig.events).toEqual([]);
  });

  it('R38 (amendment of 10.12.2026): the forced read fails: 400 with the read reason, nothing written', async () => {
    const rig = await rigOf({
      listKnown: true,
      poe2: ENDED,
      rereads: [{ ok: false, error: 'refused: budget' }],
    });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      400,
      {
        code: 'bad_request',
        message: 'the league is not on the trade site list',
        details: { game: 'poe2', league: 'Conquerors of Wraeclast', read: 'refused: budget' },
      },
    ]);
    expect(rig.leagueOf('poe2')).toBe('Forbidden Rites');
    expect(rig.events).toEqual([]);
  });

  it('review W2: 10 refused switches in a row make one forced read, each answers the plain 400', async () => {
    const rig = await rigOf({ listKnown: true, poe2: ENDED, rereads: [listed(ENDED)] });
    const codes: number[] = [];
    for (let click = 0; click < 10; click += 1) {
      codes.push((await send(rig.app, { body: NEW })).statusCode);
    }

    expect(codes).toEqual(Array.from({ length: 10 }, () => 400));
    expect(rig.reads).toEqual(['poe1 watch', 'poe2 watch', 'poe2 switch']);
  });

  it('review W3: with the list unknown a switch forces one read; the league listed now, it switches', async () => {
    const rig = await rigOf({ listKnown: false, rereads: [listed(POE2_LIST)] });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      200,
      { ok: true, game: 'poe2', league: 'Conquerors of Wraeclast' },
    ]);
    expect(rig.reads).toEqual(['poe1 watch', 'poe2 watch', 'poe2 switch']);
  });

  it('review W3: with the list unknown and the forced read failing: 409 with the read reason, nothing written', async () => {
    const rig = await rigOf({
      listKnown: false,
      rereads: [{ ok: false, error: 'GGG answered 503' }],
    });
    const res = await send(rig.app, { body: NEW });

    expect([res.statusCode, bodyOf(res)]).toEqual([
      409,
      {
        code: 'conflict',
        message: 'the league list is unknown, nothing was changed',
        details: { game: 'poe2', read: 'GGG answered 503' },
      },
    ]);
    expect(rig.events).toEqual([]);
  });

  it('R38: a listed league and an SSF league make no forced read', async () => {
    const rig = await rigOf({ listKnown: true });
    await send(rig.app, {
      body: JSON.stringify({ game: 'poe2', league: 'SSF Conquerors of Wraeclast' }),
    });
    await send(rig.app, { body: NEW });

    expect(rig.reads).toEqual(['poe1 watch', 'poe2 watch']);
  });

  it('AC42: the offered league is dismissed, another name is refused 409', async () => {
    const rig = await rigOf({ listKnown: true });
    const other = await send(rig.app, {
      path: '/leagues/dismiss',
      body: JSON.stringify({ game: 'poe2', league: 'Standard' }),
    });
    const offered = await send(rig.app, { path: '/leagues/dismiss', body: NEW });

    expect([other.statusCode, offered.statusCode, bodyOf(offered)]).toEqual([
      409,
      200,
      { ok: true, game: 'poe2', league: 'Conquerors of Wraeclast' },
    ]);
  });
});
