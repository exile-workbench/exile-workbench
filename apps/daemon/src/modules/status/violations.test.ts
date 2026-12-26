// @layer module. The violation ledger (S1 R26, AC26): counts per GGG schema, logs once per schema per 3600000 ms of the monotonic clock, never the body.
import { describe, expect, it } from 'vitest';
import type { ContractViolation, ViolationCount } from '@exile-workbench/contracts';
import {
  createViolationLedger,
  VIOLATION_LOG_EVERY_MS,
  type ViolationLogFields,
} from './violations.ts';

type LogLine = { readonly fields: ViolationLogFields; readonly message: string };

const BODY_TEXT = 'body-text-that-must-not-be-logged';
const PRICE_PATH = ['result', 0, 'listing', 'price', 'amount'] as const;

const fetchViolation = {
  kind: 'contract',
  schema: 'Trade2FetchAnswer',
  issues: [
    { path: PRICE_PATH, message: `Invalid input: expected number, received "${BODY_TEXT}"` },
  ],
} as const satisfies ContractViolation;

const fakeClock = () => {
  const time = { now: 1_800_000_000_000, mono: 5_000 };
  return {
    time,
    clock: { nowMs: () => time.now, monoMs: () => time.mono },
  };
};

const fakeLogger = () => {
  const lines: LogLine[] = [];
  return {
    lines,
    logger: {
      warn: (fields: ViolationLogFields, message: string): void => {
        lines.push({ fields, message });
      },
    },
  };
};

describe('violation ledger', () => {
  it('two fetch failures count 2 with the last path and log one body-free line, and a third after 3600000 ms logs again', () => {
    const { time, clock } = fakeClock();
    const { lines, logger } = fakeLogger();
    const ledger = createViolationLedger({ clock, logger });

    ledger.record('Trade2FetchAnswer', fetchViolation, 'fetch');
    time.now += 60_000;
    time.mono += 60_000;
    ledger.record('Trade2FetchAnswer', fetchViolation, 'fetch');

    expect(ledger.read()).toEqual({
      Trade2FetchAnswer: {
        count: 2,
        lastAtMs: time.now,
        lastPath: 'result.0.listing.price.amount',
      } satisfies ViolationCount,
    });
    expect(lines).toEqual<LogLine[]>([
      {
        fields: {
          schema: 'Trade2FetchAnswer',
          path: 'result.0.listing.price.amount',
          family: 'fetch',
        },
        message: 'contract violation',
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(BODY_TEXT);

    time.mono = 5_000 + VIOLATION_LOG_EVERY_MS;
    ledger.record('Trade2FetchAnswer', fetchViolation, 'fetch');

    expect(lines).toHaveLength(2);
    expect(ledger.read().Trade2FetchAnswer?.count).toBe(3);
  });

  it('throttles each schema on its own and reads an empty path for a violation without issues', () => {
    const { clock } = fakeClock();
    const { lines, logger } = fakeLogger();
    const ledger = createViolationLedger({ clock, logger });

    ledger.record('Trade2FetchAnswer', fetchViolation, 'fetch');
    ledger.record('Trade2SearchAnswer', { ...fetchViolation, issues: [] }, 'search');

    expect(lines.map((line) => line.fields.schema)).toEqual([
      'Trade2FetchAnswer',
      'Trade2SearchAnswer',
    ]);
    expect(ledger.read().Trade2SearchAnswer?.lastPath).toBe('');
  });
});
