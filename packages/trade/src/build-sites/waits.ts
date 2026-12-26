// The waits build sites ask for with a 429 (S43 R21): kept in the daemon's meta store over a restart, counted on the monotonic clock while the daemon runs.
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import { MAX_RESTORED_SPAN_MS, TOO_MANY_REQUESTS } from '../bank/constants.ts';
import { parseRateHeaders } from '../bank/headers.ts';
import type { MonotonicClock, WallClock } from '../bank/types.ts';

/** R20: the wait of a 429 that names none, or none that can be read. */
const BUILD_SITE_WAIT_MS = 60_000;

/** The daemon's meta store, by shape. */
export type WaitsMeta = {
  readonly get: (key: string) => Result<string | null, unknown>;
  /** Rejects when the value is not on the disk. The store logs it. */
  readonly putDurable: (key: string, value: string) => Promise<void>;
};

type StartedWait = {
  readonly waitMs: number;
  /** False: the wait holds in this run, a restart forgets it. */
  readonly isStored: boolean;
};

export type Waits = {
  /** 0 when the host may be asked. */
  readonly leftMs: (host: string) => number;
  /** Holds from the call on, before it is stored. */
  readonly start: (host: string, headers: Readonly<Record<string, string>>) => Promise<StartedWait>;
};

export type WaitsDeps = {
  readonly meta: WaitsMeta;
  readonly clock: { readonly mono: Pick<MonotonicClock, 'now'>; readonly wall: WallClock };
};

const StoredWaitSchema = z.strictObject({
  endsAt: z.number(),
  lengthMs: z.number().positive().max(MAX_RESTORED_SPAN_MS),
});

const keyOf = (host: string): string => `build_site_wait:${host}`;

// The one date form HTTP senders may write (RFC 9110, IMF-fixdate).
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/u;

const untilDate = (raw: string | undefined, nowMs: number): number => {
  const ms = raw !== undefined && HTTP_DATE.test(raw) ? Date.parse(raw) - nowMs : 0;
  return Number.isFinite(ms) ? ms : 0;
};

// At most 30 days, as the bank holds a restored span: a longer one is no wait a site means.
const askedMs = (headers: Readonly<Record<string, string>>, nowMs: number): number => {
  const seconds = parseRateHeaders(headers, TOO_MANY_REQUESTS)?.retryAfterMs ?? 0;
  const ms = seconds > 0 ? seconds : untilDate(headers['retry-after'], nowMs);
  return ms > 0 ? Math.min(ms, MAX_RESTORED_SPAN_MS) : BUILD_SITE_WAIT_MS;
};

export const createWaits = ({ meta, clock }: WaitsDeps): Waits => {
  // The monotonic end per host: a wall clock that steps while the daemon runs moves none.
  const ends = new Map<string, number>();

  // An entry that cannot be read was a wait of unknown length: the default one, never none.
  const storedLeftMs = (host: string): number => {
    const row = meta.get(keyOf(host));
    if (row.ok && row.value === null) {
      return 0;
    }
    const stored = row.ok ? parseJson(row.value ?? '', StoredWaitSchema, 'build-site wait') : row;
    return stored.ok
      ? Math.min(Math.max(0, stored.value.endsAt - clock.wall.now()), stored.value.lengthMs)
      : BUILD_SITE_WAIT_MS;
  };

  const endOf = (host: string): number => {
    const end = ends.get(host) ?? clock.mono.now() + storedLeftMs(host);
    ends.set(host, end);
    return end;
  };

  return {
    leftMs: (host) => Math.max(0, endOf(host) - clock.mono.now()),
    start: async (host, headers) => {
      const now = clock.wall.now();
      const waitMs = askedMs(headers, now);
      ends.set(host, clock.mono.now() + waitMs);
      const text = JSON.stringify({ endsAt: now + waitMs, lengthMs: waitMs });
      const isStored = await meta.putDurable(keyOf(host), text).then(
        () => true,
        () => false,
      );
      return { waitMs, isStored };
    },
  };
};
