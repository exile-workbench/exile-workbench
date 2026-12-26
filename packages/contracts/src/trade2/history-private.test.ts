// @layer module. S12c R1 (E-S12c-10): the user's recorded history answer, kept whole in private/ only, passes the schema with its 100 records. Skipped where private/ is absent (every worktree).
import { createHash } from 'node:crypto';
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs without it
import { existsSync } from 'node:fs'; // eslint-disable-line no-restricted-imports -- an existence probe only: the read goes through readFixture
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import { Trade2HistoryAnswerSchema } from './history.ts';

const WHOLE = 'private/fixtures/trade2/history/poe1-shape-whole.json';
const SOURCE = 'private/fixtures/trade2/history/SOURCE.md';
const present = existsSync(fileURLToPath(new URL(`../../../../${WHOLE}`, import.meta.url)));

describe.skipIf(!present)('trade2 history private answer', () => {
  it('the private whole answer passes Trade2HistoryAnswerSchema with 100 records and 100 distinct item_id, and its sha256 equals the SOURCE row', () => {
    const text = readFixture(WHOLE);
    const raw = parseJsonText(text);
    expect(raw.ok).toBe(true);
    const parsed = Trade2HistoryAnswerSchema.safeParse(raw.ok ? raw.value : null);
    expect(parsed.success).toBe(true);
    const records = parsed.success ? parsed.data.result : [];
    expect(records).toHaveLength(100);
    expect(new Set(records.map((record) => record.item_id)).size).toBe(100);
    const sha = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
    expect(/\b([0-9a-f]{64})\b/.exec(readFixture(SOURCE))?.[1]).toBe(sha);
  });
});
