// @layer module. S28 R2, AC2: the PoE1 history answer parses through the PoE1 client's history; the private whole answer only where private/ exists (every worktree skips it).
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs without it
import { existsSync } from 'node:fs'; // eslint-disable-line no-restricted-imports -- an existence probe only: the read goes through readFixture
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { always, clickCall, gameHarness } from './games.testing.ts';

const SYNTHETIC = 'packages/contracts/fixtures/trade2/history/poe1-shape-synthetic.json';
const WHOLE = 'private/fixtures/trade2/history/poe1-shape-whole.json';
const present = existsSync(fileURLToPath(new URL(`../../../../${WHOLE}`, import.meta.url)));

const answerOf = (text: string) =>
  always({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(text),
  });

const itemIds = async (text: string): Promise<readonly string[] | string> => {
  const h = gameHarness('poe1', answerOf(text));
  const read = await h.client.history({ ...clickCall(), league: 'Mercenaries' });
  return read.ok ? read.value.records.map((r) => r.item_id) : read.error.kind;
};

describe('PoE1 history shape', () => {
  it("the synthetic PoE1 tape parses through the PoE1 client's history, and the private whole answer parses when private is present", async () => {
    expect(await itemIds(readFixture(SYNTHETIC))).toEqual([
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
      '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
    ]);
  });
});

// S12c's rule: the user's whole answer is kept in private/ only.
describe.skipIf(!present)('PoE1 history shape, private whole answer', () => {
  it('the private whole answer parses through the PoE1 client with its 100 records', async () => {
    expect(new Set(await itemIds(readFixture(WHOLE))).size).toBe(100);
  });
});
