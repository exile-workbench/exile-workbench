// @layer unit. R5 (AC5): a securable search body reaches the transport byte for byte, whatever its spelling.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTrade2Client } from './create.ts';
import { tapeToResponse } from './fixtures/tape.ts';
import {
  createFakeBank,
  createFakeTransport,
  createMemoryArchive,
  fakeSession,
} from './testing.ts';

const R3 = 'packages/contracts/fixtures/trade2/r3.json';

type Json = fc.JsonValue;

/** Spelling choices drawn once per body and used in turn: whitespace runs and which characters to escape. */
type Spelling = { readonly spaces: readonly string[]; readonly escapes: readonly boolean[] };

/** Cycles through a spelling's choices so every token takes the next one. */
const speller = (
  spelling: Spelling,
): { readonly ws: () => string; readonly escape: () => boolean } => {
  let space = 0;
  let escape = 0;
  return {
    ws: () => {
      space += 1;
      return spelling.spaces[space % spelling.spaces.length] ?? '';
    },
    escape: () => {
      escape += 1;
      return spelling.escapes[escape % spelling.escapes.length] ?? false;
    },
  };
};

const hex4 = (code: number): string => `\\u${code.toString(16).padStart(4, '0')}`;

/** A JSON string literal: required escapes always, any other code unit as `\uXXXX` when the speller says so. */
const renderString = (value: string, s: ReturnType<typeof speller>): string => {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const char = value.charAt(i);
    if (char === '"' || char === '\\' || code < 0x20 || s.escape()) {
      out += hex4(code);
    } else {
      out += char;
    }
  }
  return `${out}"`;
};

type Entries = readonly (readonly [string, Json | undefined])[];

const render = (value: Json | undefined, s: ReturnType<typeof speller>): string => {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    return JSON.stringify(value ?? null);
  }
  if (typeof value === 'string') {
    return renderString(value, s);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => [s.ws(), render(v, s), s.ws()].join('')).join(',')}]`;
  }
  return renderObject(Object.entries(value), s);
};

const renderObject = (entries: Entries, s: ReturnType<typeof speller>): string => {
  const members = entries.map(([k, v]) =>
    [s.ws(), renderString(k, s), s.ws(), ':', s.ws(), render(v, s), s.ws()].join(''),
  );
  return `{${members.join(',')}}`;
};

const member = (reserved: readonly string[]): fc.Arbitrary<readonly [string, Json]> =>
  fc.tuple(
    fc.string({ maxLength: 8 }).filter((k) => !reserved.includes(k)),
    fc.jsonValue({ maxDepth: 2 }),
  );

const uniqueMembers = (reserved: readonly string[]): fc.Arbitrary<Entries> =>
  fc.uniqueArray(member(reserved), { maxLength: 4, selector: ([k]) => k });

/** A securable body: extra members around `query` and around `status`, in a drawn order. */
const securableBody = fc
  .record({
    top: uniqueMembers(['query']),
    query: uniqueMembers(['status']),
    topAt: fc.nat(),
    queryAt: fc.nat(),
    spelling: fc.record({
      spaces: fc.array(fc.constantFrom('', ' ', '\n', '\t', '\r\n', '  '), { minLength: 1 }),
      escapes: fc.array(fc.boolean(), { minLength: 1 }),
    }),
  })
  .map(({ top, query, topAt, queryAt, spelling }) => {
    const s = speller(spelling);
    const insert = <T>(list: readonly T[], at: number, item: T): T[] => {
      const copy = [...list];
      copy.splice(at % (list.length + 1), 0, item);
      return copy;
    };
    const status: readonly [string, Json] = ['status', { option: 'securable' }];
    const queryText = renderObject(insert(query, queryAt, status), s);
    const members = insert(
      top.map(([k, v]) => `${s.ws()}${renderString(k, s)}${s.ws()}:${s.ws()}${render(v, s)}`),
      topAt,
      `${s.ws()}${renderString('query', s)}${s.ws()}:${s.ws()}${queryText}`,
    );
    return `${s.ws()}{${members.join(',')}${s.ws()}}${s.ws()}`;
  });

describe('search body', () => {
  it('any securable JSON body with arbitrary whitespace, key order and unicode escapes reaches the transport byte for byte', async () => {
    const raw = parseJson(readFixture(R3), z.unknown(), R3);
    if (!raw.ok) {
      throw new Error('r3.json is not JSON');
    }
    const answer = tapeToResponse(raw.value);

    await fc.assert(
      fc.asyncProperty(securableBody, async (body) => {
        const clock = createFakeClock();
        const bank = createFakeBank();
        const transport = createFakeTransport(async () =>
          Promise.resolve({ ok: true, value: answer }),
        );
        const archive = createMemoryArchive();
        const client = createTrade2Client({
          acquire: bank.acquire,
          observe: bank.observe,
          transport,
          session: fakeSession('abc123def456'),
          appendRecord: archive.append,
          archiveWritable: async () => Promise.resolve(true),
          clock: { mono: clock.mono, wall: clock.wall },
          rng: () => 'record-1',
          userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
          log: { warn: () => undefined },
        });

        const result = await client.search({
          league: 'Forbidden Rites',
          body,
          priority: 'click',
          origin: 'property',
          signal: new AbortController().signal,
        });

        expect(result.ok).toBe(true);
        expect(transport.calls.map((c) => c.body)).toEqual([body]);
        expect(archive.records[0]?.requestBody).toBe(body);
      }),
      { numRuns: 200 },
    );
  });
});
