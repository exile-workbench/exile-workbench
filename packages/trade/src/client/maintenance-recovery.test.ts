// @layer unit. The publisher's maintenance window (live 11.12.2026: 502s and 403s for about 12 hours before a release)
// through S3's client over S2's real bank on a fake clock: nothing it leaves behind (gate, strike, incident, session
// verdict, persisted row) holds the first price search once the site answers 200 again, restart or not (S2 R13, R16,
// R27; S3 R10, R11, R25). One outage is run once per file; every test reads it and never changes it.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Priority, type Result } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BACKGROUND_SEARCHES_PER_HOUR, BACKGROUND_WINDOW_MS } from '../bank/constants.ts';
import type { RawRows, TransportFailure, TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { makeBank, WALL_START_MS, type Harness } from '../testing/fake-bank.ts';
import type { FakeStore } from '../testing/fake-store.ts';
import { createTrade2Client } from './create.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import { createFakeTransport, createMemoryArchive, fakeSession } from './testing.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const OUTAGE_HOURS = 12;
/** A background search every 5 min (12 an hour, over S2 R16's 8) and a click every 30 min. */
const STEP_MINUTES = 5;
const CLICK_EVERY_MINUTES = 30;
const LEAGUE = 'Forbidden Rites';
const SEARCH_TAPE = 'packages/contracts/fixtures/trade2/r3.json';
const SYNTHETIC = 'packages/trade/src/client/fixtures/synthetic/';

/** A tape file's JSON; null (which `tapeToResponse` refuses by name) when it is none. */
const tapeOf = (file: string): unknown => {
  const raw = parseJson(readFixture(file), z.unknown(), file);
  return raw.ok ? raw.value : null;
};

const SEARCH_BODY = JSON.stringify(
  z.looseObject({ requestBody: z.unknown() }).parse(tapeOf(SEARCH_TAPE)).requestBody,
);
const UP = tapeToResponse(tapeOf(SEARCH_TAPE));
/** Cloudflare's empty 502, no rate headers (synthetic, the live answer's status). */
const BAD_GATEWAY = tapeToResponse(tapeOf(`${SYNTHETIC}synthetic-empty-502.json`));
const UNAUTHORIZED = tapeToResponse(tapeOf(`${SYNTHETIC}synthetic-401.json`));
/** GGG's JSON error under 403 with its rate headers: no maintenance answer is recorded, so 401's tape under 403. */
const FORBIDDEN = { ...UNAUTHORIZED, status: 403 } as const satisfies TransportResponse;

type Site = { mode: 'down-502' | 'down-403' | 'up' };

const siteAnswer = (site: Site): TransportResponse =>
  ({ 'down-502': BAD_GATEWAY, 'down-403': FORBIDDEN, up: UP })[site.mode];

const OWN = { id: 'own', account: 'acc', exit: 'direct' } as const;

const clientOver = (harness: Harness, site: Site) => {
  const transport = createFakeTransport(
    async (): Promise<Result<TransportResponse, TransportFailure>> =>
      Promise.resolve({ ok: true, value: siteAnswer(site) }),
    OWN,
  );
  let records = 0;
  const client = createTrade2Client({
    acquire: harness.bank.acquire,
    observe: (o) => {
      harness.bank.observe(o);
    },
    transport,
    session: fakeSession('abc123def456'),
    appendRecord: createMemoryArchive().append,
    archiveWritable: async () => Promise.resolve(true),
    clock: { mono: harness.clock.mono, wall: harness.clock.wall },
    rng: () => {
      records += 1;
      return `record-${String(records)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  return { client, transport };
};

type Rig = ReturnType<typeof clientOver>;

/** One search at `priority`: its result and how many requests it put on the wire. */
const searchOnce = async (rig: Rig, priority: Priority) => {
  const before = rig.transport.calls.length;
  const result = await rig.client.search({
    priority,
    origin: priority === 'click' ? 'overlay' : 'market-watch',
    signal: new AbortController().signal,
    league: LEAGUE,
    body: SEARCH_BODY,
  });
  return { result, sent: rig.transport.calls.length - before };
};

/** A search that waits at the bank resolves while the clock moves, never on a frozen clock. */
const settled = async <T>(harness: Harness, pending: Promise<T>, ms: number): Promise<T> => {
  await harness.clock.advanceSettled(ms);
  return pending;
};

const maxInAnyWindow = (instants: readonly number[]): number =>
  Math.max(
    0,
    ...instants.map(
      (t0) => instants.filter((t) => t >= t0 && t < t0 + BACKGROUND_WINDOW_MS).length,
    ),
  );

/** The newest saved row per id of one kind, as the store answers the next start. */
const newestRows = (store: FakeStore, kind: 'snapshot' | 'history' | 'incidents') =>
  Object.fromEntries(store.calls.filter((c) => c.row.kind === kind).map((c) => [c.row.id, c.json]));

type Outage = {
  readonly clicks: readonly { readonly sent: number; readonly kind: string }[];
  readonly background: readonly number[];
  readonly sentInOutage: number;
  readonly sessionAtEnd: string;
  /** Every family's `gatedMs` and the status incidents when the outage ends, before the site is back. */
  readonly gatedAtEnd: readonly number[];
  readonly incidentsAtEnd: number;
  readonly back: { readonly ok: boolean; readonly sent: number; readonly session: string };
  readonly rows: RawRows;
};

/** 12 h of 502 and 403 alternating hourly, then one click on the site that is back; the first process stopped. */
const runOutage = async (): Promise<Outage> => {
  const site: Site = { mode: 'down-502' };
  const first = await makeBank({});
  const rig = clientOver(first, site);
  const background: number[] = [];
  const clicks: { readonly sent: number; readonly kind: string }[] = [];
  const half = (STEP_MINUTES * MINUTE_MS) / 2;
  for (let minute = 0; minute < OUTAGE_HOURS * 60; minute += STEP_MINUTES) {
    site.mode = Math.floor(minute / 60) % 2 === 0 ? 'down-502' : 'down-403';
    const at = first.clock.wall.now();
    const job = await settled(first, searchOnce(rig, 'background'), half);
    background.push(...Array.from({ length: job.sent }, () => at));
    if (minute % CLICK_EVERY_MINUTES === 0) {
      const click = await settled(first, searchOnce(rig, 'click'), half);
      clicks.push({ sent: click.sent, kind: click.result.ok ? 'ok' : click.result.error.kind });
    } else {
      await first.clock.advanceSettled(half);
    }
  }
  const status = first.bank.status();
  const sentInOutage = rig.transport.calls.length;
  const sessionAtEnd = rig.client.status().session;
  site.mode = 'up';
  const back = await settled(first, searchOnce(rig, 'click'), MINUTE_MS);
  await first.bank.stop();
  return {
    clicks,
    background,
    sentInOutage,
    sessionAtEnd,
    gatedAtEnd: Object.values(status.families).flatMap((f) => (f === undefined ? [] : [f.gatedMs])),
    incidentsAtEnd: status.incidents.length,
    back: { ok: back.result.ok, sent: back.sent, session: rig.client.status().session },
    rows: {
      snapshots: newestRows(first.store, 'snapshot'),
      histories: newestRows(first.store, 'history'),
      incidents: newestRows(first.store, 'incidents'),
    },
  };
};

const SnapshotGates = z.looseObject({
  families: z.array(z.looseObject({ name: z.string(), gateUntilMs: z.number() })),
});

describe('maintenance recovery: 12 h of 502 and 403 alternating hourly, a background search every 5 min and a click every 30 min', () => {
  let outage: Outage | null = null;
  const built = (): Outage => {
    if (outage === null) {
      throw new Error('the outage did not run');
    }
    return outage;
  };

  beforeAll(async () => {
    outage = await runOutage();
  });

  it('each click is refused on exactly one request (S3 R10 a 502 is http, R11 a JSON 403 is session), and the session reads refused at the end', () => {
    const { clicks, sessionAtEnd } = built();
    expect(clicks).toHaveLength((OUTAGE_HOURS * 60) / CLICK_EVERY_MINUTES);
    expect(clicks.every((c) => c.sent === 1 && c.kind !== 'ok')).toBe(true);
    expect(new Set(clicks.map((c) => c.kind))).toEqual(new Set(['transport', 'trade-error']));
    expect(sessionAtEnd).toBe('refused');
  });

  it('background searches are held to the S2 R16 ceiling in every rolling window, so the outage sends at most ceiling * hours + clicks', () => {
    const { background, clicks, sentInOutage } = built();
    expect(maxInAnyWindow(background)).toBe(BACKGROUND_SEARCHES_PER_HOUR);
    expect(sentInOutage).toBeLessThanOrEqual(
      OUTAGE_HOURS * BACKGROUND_SEARCHES_PER_HOUR + clicks.length,
    );
  });

  it('no family is gated and no incident is recorded when the outage ends, live or saved (S2 R13, R27)', () => {
    const { gatedAtEnd, incidentsAtEnd, rows } = built();
    expect(gatedAtEnd.length).toBeGreaterThan(0);
    expect(gatedAtEnd.every((ms) => ms === 0)).toBe(true);
    expect(incidentsAtEnd).toBe(0);
    expect(rows.incidents).toEqual({ own: '[]' });
    const snapshot = parseJson(rows.snapshots['own'] ?? '', SnapshotGates, 'bank snapshot');
    const families = snapshot.ok ? snapshot.value.families : [];
    expect(families.length).toBeGreaterThan(0);
    expect(families.map((f) => [f.name, f.gateUntilMs])).toEqual(families.map((f) => [f.name, 0]));
  });

  it('the first click once the site is back is answered ok on one request and the session reads ok (S3 R25)', () => {
    expect(built().back).toEqual({ ok: true, sent: 1, session: 'ok' });
  });

  it('a restart from the saved rows sends the first click at once and answers ok once the site is back', async () => {
    const site: Site = { mode: 'down-403' };
    const second = await makeBank({
      clock: createFakeClock({ wallMs: WALL_START_MS + OUTAGE_HOURS * HOUR_MS }),
      script: (store) => {
        store.scriptRead([{ ok: true, value: built().rows }]);
      },
    });
    const again = clientOver(second, site);
    expect((await settled(second, searchOnce(again, 'click'), MINUTE_MS)).sent).toBe(1);
    site.mode = 'up';
    const restarted = await settled(second, searchOnce(again, 'click'), MINUTE_MS);
    await second.bank.stop();
    expect({ ok: restarted.result.ok, sent: restarted.sent }).toEqual({ ok: true, sent: 1 });
  });
});
