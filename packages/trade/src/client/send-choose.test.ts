// @layer unit. S27 R15, R16, R18 / AC8: which identity each request kind is granted, sent, observed and recorded on, over fake transports and a fake bank.
import { parseJson, type Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { TransportRequest } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import type { TransportChooser } from './choose.ts';
import { classify } from './classify.ts';
import { tapeAnswer } from './games.testing.ts';
import { sendAs, type SendDeps } from './send.ts';
import { createClientState } from './state.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  type FakeTransport,
} from './testing.ts';
import type { RequestKind } from './types.ts';

const REQUEST: TransportRequest = { method: 'GET', path: '/any', body: null } as const;
const LEAVING = {
  poe1: ['search', 'fetch', 'exchange', 'leagues', 'trade-data'],
  poe2: ['search', 'fetch'],
} as const;
const HOME_AGENT = 'ExileWorkbench/0.0.0 (contact: user@example.com)';
const LOCAL_AGENT = 'ExileWorkbench/0.0.0 (contact: other@example.com)';
/** A kind no client sends today: S29's, or any added later (D-S27P-4). */
const LATER = parseJson(
  '"stash"',
  z.custom<RequestKind>((v) => typeof v === 'string'),
  'kind',
);

const laterKind = (): RequestKind => {
  if (!LATER.ok) {
    throw new Error('the later kind did not parse');
  }
  return LATER.value;
};

type Rig = {
  readonly deps: SendDeps;
  readonly bank: ReturnType<typeof createFakeBank>;
  readonly archive: ReturnType<typeof createMemoryArchive>;
  readonly transports: readonly FakeTransport[];
  readonly asked: RequestKind[];
};

type RigOptions = {
  readonly localStatus?: number;
  readonly game?: Game;
  readonly session?: string | null;
  /** The bank refuses this identity's grants. */
  readonly refuses?: string;
  readonly localAgent?: string;
};

const transportOf = (id: string, status = 200): FakeTransport =>
  createFakeTransport(
    async () =>
      Promise.resolve({
        ok: true,
        value: { ...tapeAnswer('packages/contracts/fixtures/trade2/r3.json'), status },
      }),
    { id, account: 'x#1', exit: 'proxied' },
  );

const rigOf = (answer: TransportChooser | undefined, options: RigOptions = {}): Rig => {
  const { game, session = 'fixture0session', localAgent } = options;
  const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
  const bank = createFakeBank(async (req) =>
    Promise.resolve(
      req.identity === options.refuses
        ? { kind: 'refused', reason: 'background-ceiling', retryAfterMs: 5 }
        : { kind: 'granted' },
    ),
  );
  const archive = createMemoryArchive();
  const home = transportOf('own');
  const bare = transportOf('a-1', options.localStatus ?? 200);
  const local = localAgent === undefined ? bare : { ...bare, userAgent: localAgent };
  const asked: RequestKind[] = [];
  const deps: SendDeps = {
    acquire: bank.acquire,
    observe: bank.observe,
    transport: home,
    others: [local],
    ...(answer === undefined
      ? {}
      : {
          choose: (request) => {
            asked.push(request.kind);
            return answer(request);
          },
        }),
    session: fakeSession(session),
    appendRecord: archive.append,
    state: createClientState({
      clock: clock.mono,
      archiveWritable: async () => Promise.resolve(true),
    }),
    clock: { mono: clock.mono, wall: clock.wall },
    rng: () => 'record-1',
    userAgent: HOME_AGENT,
    ...(game === undefined ? {} : { game }),
    log: { warn: () => undefined },
  };
  return { deps, bank, archive, transports: [home, local], asked };
};

const send = async (
  rig: Rig,
  kind: RequestKind,
  { namesOwnAccount }: { readonly namesOwnAccount: boolean } = { namesOwnAccount: false },
) => {
  const spec = {
    kind,
    priority: 'click',
    origin: 'panel',
    signal: new AbortController().signal,
    request: REQUEST,
    league: null,
    queryId: null,
    parentId: null,
    chunk: null,
    namesOwnAccount,
  } as const;
  // The answer is a search's whatever the kind: this file is about the identity, and a later kind has no classifier.
  return sendAs(rig.deps, spec, (response) => classify('search', response));
};

/** The identity the request was granted, sent, observed and recorded on: one name when all four agree. */
const sentOn = async (rig: Rig, kind: RequestKind): Promise<readonly string[]> => {
  await send(rig, kind);
  const sent = rig.transports.filter((t) => t.calls.length > 0).map((t) => t.identity.id);
  const granted = rig.bank.requests.map((r) => r.identity);
  const observed = rig.bank.observed.map((o) => o.identity);
  const recorded = rig.archive.records.map((r) => r.identity);
  expect({ granted, observed, recorded }).toEqual({
    granted: sent,
    observed: sent,
    recorded: sent,
  });
  return sent;
};

describe('transport choice by kind', () => {
  it('account and history requests with a chooser answering a-1 go on own and never call it, a kind outside the five goes on own, search fetch exchange leagues and trade-data of PoE1 and search and fetch of PoE2 with a-9 a-1 go on a-1, and an empty answer, a-9 only, a throw or null go on own', async () => {
    for (const kind of ['account', 'history', laterKind()] as const) {
      const rig = rigOf(() => ['a-1']);
      expect(await sentOn(rig, kind), kind).toEqual(['own']);
      expect(rig.asked, kind).toEqual([]);
    }
    for (const game of ['poe1', 'poe2'] as const) {
      for (const kind of LEAVING[game]) {
        const rig = rigOf(() => ['a-9', 'a-1'], { game });
        expect(await sentOn(rig, kind), `${game} ${kind}`).toEqual(['a-1']);
        expect(rig.asked, kind).toEqual([kind]);
      }
    }
    const notAnArray = parseJson('null', z.custom<readonly string[]>(), 'answer');
    const answers: readonly TransportChooser[] = [
      () => [],
      () => ['a-9'],
      () => {
        throw new Error('no route');
      },
      () => (notAnArray.ok ? notAnArray.value : ['a-1']),
    ];
    for (const answer of answers) {
      const rig = rigOf(answer);
      expect(await sentOn(rig, 'search')).toEqual(['own']);
      expect(rig.asked).toEqual(['search']);
    }
    expect(await sentOn(rigOf(undefined), 'search')).toEqual(['own']);
  });

  it("an answer on a-1 never changes the session verdict, which is home's cookie's (R25): a 401 there leaves it unknown", async () => {
    const onLocal = rigOf(() => ['a-1'], { localStatus: 401 });
    await send(onLocal, 'search');
    expect(onLocal.archive.records.map((r) => [r.identity, r.status])).toEqual([['a-1', 401]]);
    expect(onLocal.deps.state.status().session).toBe('unknown');

    const onHome = rigOf(() => []);
    await send(onHome, 'search');
    expect(onHome.deps.state.status().session).toBe('ok');
  });

  it('a PoE2 exchange, leagues or trade-data request goes on own and never calls the chooser, and a client of no game is PoE2', async () => {
    for (const game of ['poe2', undefined] as const) {
      for (const kind of ['exchange', 'leagues', 'trade-data'] as const) {
        const rig = rigOf(() => ['a-1'], game === undefined ? {} : { game });
        expect(await sentOn(rig, kind), kind).toEqual(['own']);
        expect(rig.asked, kind).toEqual([]);
      }
    }
  });

  it("a search that names the user's own account goes on own and never calls the chooser, in either game", async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const rig = rigOf(() => ['a-1'], { game });
      await send(rig, 'search', { namesOwnAccount: true });
      expect(
        rig.archive.records.map((r) => r.identity),
        game,
      ).toEqual(['own']);
      expect(
        rig.bank.requests.map((r) => r.identity),
        game,
      ).toEqual(['own']);
      expect(rig.asked, game).toEqual([]);
    }
  });

  it("a record's user-agent is the sending transport's: home's the client's, a local one's its own, unknown when it names none", async () => {
    const agents: unknown[] = [];
    const rigs = [
      rigOf(() => []),
      rigOf(() => ['a-1'], { localAgent: LOCAL_AGENT }),
      rigOf(() => ['a-1']),
    ];
    for (const rig of rigs) {
      await send(rig, 'search');
      agents.push(rig.archive.records[0]?.requestHeaders['user-agent']);
    }
    expect(agents).toEqual([HOME_AGENT, LOCAL_AGENT, 'unknown']);
  });
});

describe("home's session check", () => {
  const noSession = { result: { ok: false, error: { kind: 'refused', reason: 'no-session' } } };
  const identitiesOf = (rig: Rig) => ({
    asked: rig.bank.requests.map((r) => r.identity),
    sent: rig.transports.filter((t) => t.calls.length > 0).map((t) => t.identity.id),
  });

  it("a local identity sends without home's cookie", async () => {
    const rig = rigOf(() => ['a-1'], { session: null });
    expect(await sentOn(rig, 'search')).toEqual(['a-1']);
  });

  it('home without a cookie refuses before any grant and never falls through to a local identity', async () => {
    for (const answer of [['own', 'a-1'], []]) {
      const rig = rigOf(() => answer, { session: null });
      expect(await send(rig, 'search')).toMatchObject(noSession);
      expect(identitiesOf(rig)).toEqual({ asked: [], sent: [] });
    }
  });

  it('a local identity the bank refused asks home only with a cookie', async () => {
    const without = rigOf(() => ['a-1', 'own'], { session: null, refuses: 'a-1' });
    expect(await send(without, 'search')).toMatchObject(noSession);
    expect(identitiesOf(without)).toEqual({ asked: ['a-1'], sent: [] });

    const withCookie = rigOf(() => ['a-1', 'own'], { refuses: 'a-1' });
    await send(withCookie, 'search');
    expect(identitiesOf(withCookie)).toEqual({ asked: ['a-1', 'own'], sent: ['own'] });
  });
});
