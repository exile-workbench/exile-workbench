// @layer module. S19 R14, AC15: every key of KNOWN_UNNAMED_BASES still names a line of the pinned items table, so a stale entry fails here.
// eslint-disable-next-line no-restricted-imports -- S19 AC15 reads the pinned items table beside the bundle, which readFixture cannot
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { staleKnownKeys } from './table-lines.ts';
import { KNOWN_UNNAMED_BASES, unnamedKeyOf } from './unique-candidates.ts';

const UNIQUE_MEMBER = '"unique":';

describe('known keys', () => {
  let items = '';

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    items = readFileSync(fileURLToPath(new URL('data/en/items.ndjson', bundleUrl)), 'utf8');
  }, 120_000);

  it('the committed KNOWN_UNNAMED_BASES leaves no stale key over the pinned items table, and the list plus no refName on Nowhere Mantle fails naming that key', () => {
    const check = (known: readonly string[]): string[] =>
      staleKnownKeys(items, { member: UNIQUE_MEMBER, keyOf: unnamedKeyOf, known });
    expect(check(KNOWN_UNNAMED_BASES)).toEqual([]);
    expect(check([...KNOWN_UNNAMED_BASES, 'no refName on Nowhere Mantle'])).toEqual([
      'no refName on Nowhere Mantle',
    ]);
  });
});
