// @layer unit. S1 R11, AC11: PriceRequest is strict with no league member, and a body over 1048576 UTF-8 bytes is refused before any parse.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCase } from '../../fixtures/mutate.ts';
import {
  PAGE_PRICE_FILE,
  asPriceRequest,
  priceRequestCases,
} from '../../fixtures/price-request.cases.ts';
import { parseJson, parseWith } from '../common/parse.ts';
import { PRICE_REFUSAL_STATUS } from './refusal.ts';
import { AgentPriceItemRequestSchema } from '../agent/price.ts';
import {
  ITEM_TEXT_TOO_LONG,
  MAX_ITEM_TEXT_LENGTH,
  MAX_PRICE_REQUEST_BYTES,
  PriceRequestSchema,
  parsePriceRequestText,
} from './request.ts';

type Entry = { readonly label: string; readonly request: unknown };

const entriesSchema = z.record(z.string(), z.looseObject({ request: z.unknown() }));
const pageSchema = z.looseObject({ cases: entriesSchema, errors: entriesSchema });

// Every request of the page door's test file, its cases first, then its errors.
const pageEntries = (): Entry[] => {
  const page = parseJson(readFixture(PAGE_PRICE_FILE), pageSchema, 'PagePriceFixture');
  if (!page.ok) {
    throw new Error('page-price-item-poe2.json has no cases and errors');
  }
  return [...Object.entries(page.value.cases), ...Object.entries(page.value.errors)].map(
    ([label, entry]) => ({ label, request: entry.request }),
  );
};

// Each issue as `path|message`, the path dot-joined.
const issuesOf = (request: unknown): string[] => {
  const result = parseWith(PriceRequestSchema, 'PriceRequest', asPriceRequest(request));
  return result.ok
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}|${issue.message}`);
};

describe('price request', () => {
  it('the page-price-item-poe2 requests pass except unitAbsent and unitUnknown failing at unit and unknownField failing at league, a body of 1048577 bytes is bad-request, and the x-apt-poe2-league header is not a member of the schema', () => {
    const entries = pageEntries();
    expect(entries).toHaveLength(22);
    const refused = Object.fromEntries(
      entries
        .map((entry) => [entry.label, issuesOf(entry.request)] as const)
        .filter(([, issues]) => issues.length > 0),
    );
    expect(new Set(Object.keys(refused))).toEqual(
      new Set(['unitAbsent', 'unitUnknown', 'unknownField']),
    );
    expect(refused['unitAbsent']?.map((issue) => issue.split('|')[0])).toEqual(['unit']);
    expect(refused['unitUnknown']?.map((issue) => issue.split('|')[0])).toEqual(['unit']);
    // An unknown member is refused at its own path.
    expect(refused['unknownField']).toHaveLength(1);
    expect(refused['unknownField']?.[0]).toMatch(/^league\|.*"league"/u);

    const oversized = parsePriceRequestText(`"${'a'.repeat(MAX_PRICE_REQUEST_BYTES)}`);
    expect(oversized.ok).toBe(false);
    const violation = oversized.ok ? null : oversized.error;
    expect(violation?.kind).toBe('contract');
    expect(violation?.schema).toBe('PriceRequest');
    expect(violation?.issues).toHaveLength(1);
    expect(violation?.issues[0]?.path).toEqual([]);
    expect(violation?.issues[0]?.message).toContain('1048577 bytes');
    expect(PRICE_REFUSAL_STATUS['bad-request']).toBe(400);

    // The old header's name and value sent as a body member are refused: the league is never read from a request.
    const withHeader = parsePriceRequestText(
      '{"game":"poe2","itemText":"x","unit":"exalted","x-apt-poe2-league":"Standard"}',
    );
    expect(withHeader.ok ? null : withHeader.error.issues[0]?.message).toContain(
      'x-apt-poe2-league',
    );
  });

  it('a body of exactly 1048576 bytes is parsed, and the size counts UTF-8 bytes, not characters', () => {
    const body = (text: string): string => `{"game":"poe2","unit":"chaos","itemText":"${text}"}`;
    const frame = body('').length;
    // The item text has its own bound (TS-MOD-26): JSON whitespace fills the body up to the byte cap.
    const padded = `${body('a').slice(0, -1)}${' '.repeat(MAX_PRICE_REQUEST_BYTES - frame - 1)}}`;
    expect(new TextEncoder().encode(padded).byteLength).toBe(MAX_PRICE_REQUEST_BYTES);
    expect(parsePriceRequestText(padded).ok).toBe(true);
    // 'é' is one UTF-16 unit and two UTF-8 bytes: a body under the cap in characters is over it in bytes.
    const wide = parsePriceRequestText(body('é'.repeat((MAX_PRICE_REQUEST_BYTES - frame) / 2 + 1)));
    expect(wide.ok ? null : wide.error.issues[0]?.message).toContain('bytes, over the');
  });

  it('valid JSON parses to a PriceRequest, and a syntax error is a violation', () => {
    expect(
      parsePriceRequestText('{"game":"poe2","itemText":"x","unit":"chaos","refresh":true}'),
    ).toEqual({ ok: true, value: { game: 'poe2', itemText: 'x', unit: 'chaos', refresh: true } });
    const broken = parsePriceRequestText('{"game":');
    expect(broken.ok ? null : broken.error.schema).toBe('PriceRequest');
  });

  it('an itemText of MAX_ITEM_TEXT_LENGTH characters passes and one more is refused at itemText naming the limit, in POST /price and the agent price ask of both games', () => {
    const asks = (itemText: string): readonly (readonly [z.ZodType, unknown])[] => [
      [PriceRequestSchema, { game: 'poe2', unit: 'exalted', itemText }],
      [PriceRequestSchema, { game: 'poe1', unit: 'chaos', itemText }],
      [AgentPriceItemRequestSchema, { game: 'poe2', purpose: 'p', itemText }],
      [AgentPriceItemRequestSchema, { purpose: 'p', itemText }],
    ];
    const issues = (itemText: string): string[][] =>
      asks(itemText).map(([schema, ask]) => {
        const read = schema.safeParse(ask);
        return read.success
          ? []
          : read.error.issues.map((issue) => `${issue.path.join('.')}|${issue.message}`);
      });

    expect(MAX_ITEM_TEXT_LENGTH).toBe(16_384);
    expect(issues('x'.repeat(MAX_ITEM_TEXT_LENGTH))).toEqual([[], [], [], []]);
    expect(issues('x'.repeat(MAX_ITEM_TEXT_LENGTH + 1))).toEqual(
      Array.from({ length: 4 }, () => [`itemText|${ITEM_TEXT_TOO_LONG}`]),
    );
    expect(ITEM_TEXT_TOO_LONG).toBe('itemText is longer than 16384 characters');
  });

  it('every PriceRequest case row passes', () => {
    const outcomes = priceRequestCases.flatMap((schemaCase) => runCase(schemaCase));
    expect(outcomes.filter((row) => !row.passed)).toEqual([]);
    expect(outcomes).toHaveLength(12);
  });
});
