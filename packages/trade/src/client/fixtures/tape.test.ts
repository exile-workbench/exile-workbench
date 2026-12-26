// @layer unit. The tape helper over a recorded tape and the synthetic tapes Tasks 3, 5, 7, 9, 10 and 11 replay.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { tapeToResponse } from './tape.ts';

const RECORDED_DIR = 'packages/contracts/fixtures/trade2/';
const SYNTHETIC_DIR = 'packages/trade/src/client/fixtures/synthetic/';
const SYNTHETIC_NAMES = [
  'synthetic-429',
  'synthetic-401',
  'synthetic-cf-mitigated-403',
  'synthetic-html-403',
  'synthetic-empty-502',
  'synthetic-result-x',
] as const;

const tapeFields = () => ({
  status: z.int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});
const RecordedTapeSchema = z.looseObject({
  ...tapeFields(),
  method: z.enum(['GET', 'POST']),
  path: z.string().startsWith('/api/trade2/'),
});
const SyntheticTapeSchema = z.strictObject({ ...tapeFields(), copies: z.string() });

const read = <T>(path: string, schema: z.ZodType<T>): { raw: unknown; tape: T } => {
  const raw = parseJson(readFixture(path), z.unknown(), path);
  const tape = parseJson(readFixture(path), schema, path);
  if (!raw.ok || !tape.ok) {
    throw new Error(`${path} does not parse as a tape`);
  }
  return { raw: raw.value, tape: tape.value };
};

const expectSameAnswer = (
  raw: unknown,
  tape: { status: number; headers: Record<string, string>; body: string },
): void => {
  const response = tapeToResponse(raw);
  expect(response.status).toBe(tape.status);
  expect(response.headers).toEqual(tape.headers);
  expect(response.body).toBeInstanceOf(Uint8Array);
  expect(new TextDecoder('utf-8', { fatal: true }).decode(response.body)).toBe(tape.body);
};

describe('tape', () => {
  it('a recorded tape and each synthetic tape become a TransportResponse with the same status, headers and body, and each synthetic tape names the recorded tape it copies', () => {
    const recorded = read(`${RECORDED_DIR}r6.json`, RecordedTapeSchema);
    expectSameAnswer(recorded.raw, recorded.tape);

    for (const name of SYNTHETIC_NAMES) {
      const synthetic = read(`${SYNTHETIC_DIR}${name}.json`, SyntheticTapeSchema);
      expectSameAnswer(synthetic.raw, synthetic.tape);
      // Recorded headers are lower-case: a synthetic copy keeps that shape.
      for (const key of Object.keys(synthetic.tape.headers)) {
        expect(key).toBe(key.toLowerCase());
      }
      expect(synthetic.tape.copies.startsWith(RECORDED_DIR)).toBe(true);
      expect(read(synthetic.tape.copies, RecordedTapeSchema).tape.status).toBeGreaterThan(0);
    }
  });

  it('refuses a value without status, headers and a body string', () => {
    expect(() => tapeToResponse({ status: 200, headers: {} })).toThrow(/not a trade2 tape/);
  });
});
