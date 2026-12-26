// Test doubles for S22's per-game client tests: a game's client over the fakes of `testing.ts`, and the tapes as answers.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { z } from 'zod';
import { createBackgroundCeiling, type BackgroundCeiling } from '../bank/background-ceiling.ts';
import type { TransportResponse } from '../bank/types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createTradeClient, type Trade2ClientDeps, type TradeClientOf } from './create.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
  type FakeBank,
  type FakeTransport,
  type MemoryArchive,
  type TransportScript,
} from './testing.ts';
import type { CallInput } from './types.ts';

const SESSION = 'abc123def456';
const USER_AGENT = 'ExileWorkbench/0.0.0 (contact: user@example.com)';

export type GameHarness<G extends Game> = {
  readonly client: TradeClientOf<G>;
  readonly bank: FakeBank;
  readonly transport: FakeTransport;
  readonly archive: MemoryArchive;
  readonly clock: FakeClock;
};

/** The client's deps over the given transport, bank and archive, record ids `record-1`, `record-2`, ... */
export const fakeClientDeps = (parts: {
  readonly transport: FakeTransport;
  readonly bank: Pick<FakeBank, 'acquire' | 'observe'>;
  readonly archive: MemoryArchive;
  readonly clock: FakeClock;
}): Trade2ClientDeps => {
  const sequence = { n: 0 };
  return {
    acquire: parts.bank.acquire,
    observe: parts.bank.observe,
    transport: parts.transport,
    session: fakeSession(SESSION),
    appendRecord: parts.archive.append,
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: parts.clock.mono, wall: parts.clock.wall },
    rng: () => {
      sequence.n += 1;
      return `record-${String(sequence.n)}`;
    },
    userAgent: USER_AGENT,
    log: { warn: () => undefined },
  };
};

/** One game's client over a granting fake bank, the script's transport, an in-memory archive and a fake clock. */
export const gameHarness = <G extends Game>(game: G, script: TransportScript): GameHarness<G> => {
  const clock = createFakeClock({ wallMs: 1_792_000_000_000 });
  const bank = createFakeBank();
  const transport = createFakeTransport(script);
  const archive = createMemoryArchive();
  const client = createTradeClient(fakeClientDeps({ transport, bank, archive, clock }), { game });
  return { client, bank, transport, archive, clock };
};

/** A tape file (repo-relative) as the transport's answer. */
export const tapeAnswer = (file: string): TransportResponse => {
  const raw = parseJson(readFixture(file), z.unknown(), file);
  if (!raw.ok) {
    throw new Error(`fixture ${file} is not JSON`);
  }
  return tapeToResponse(raw.value);
};

/** Answers every send with `response`. */
export const always =
  (response: TransportResponse): TransportScript =>
  async () =>
    Promise.resolve({ ok: true, value: response });

export const clickCall = (): CallInput => ({
  priority: 'click',
  origin: 'test',
  signal: new AbortController().signal,
});

/** S2 R16's own hourly ceiling, empty, for a job that must fit its passes into it. */
export const emptyBackgroundCeiling = (): BackgroundCeiling => createBackgroundCeiling();
