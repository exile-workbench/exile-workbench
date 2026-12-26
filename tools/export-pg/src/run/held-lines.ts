// The held lines of a full table (S11 R7 amended, D-S11-16): one scan of `export-pg/<table>` keeps, per key, the newest line by R18's order with its ref and the sha256 of its row, so a re-run appends only a row whose content differs.
import { createHash } from 'node:crypto';
import type { Result } from '@exile-workbench/contracts';
import type { ExportLine, ExportPgStore, OldRow } from '@exile-workbench/store';
import type { PgRow } from '../pg/port.ts';
import { keyOf, keyText, newer } from '../verify/keys.ts';
import { envelopeOf } from './replay.ts';

type HeldLine = {
  readonly digest: string;
  readonly ref: ExportLine['ref'];
  readonly exportedAt: number;
  readonly order: number;
};

/** Key text (R18) to the newest line holding it. */
export type HeldLines = ReadonlyMap<string, HeldLine>;

/** The row as the line writes it, hashed: equal digests are equal rows. */
const rowDigest = (row: OldRow): string =>
  createHash('sha256').update(JSON.stringify(row), 'utf8').digest('base64');

/** D-S11-16: every key's newest line of the table's stream; an unparsable line holds nothing, so its row is appended again. */
export const heldLines = async (
  store: Pick<ExportPgStore, 'scanStream'>,
  t: { readonly table: string; readonly key: readonly string[] },
): Promise<Result<HeldLines, string>> => {
  const held = new Map<string, HeldLine>();
  let order = 0;
  const scanned = await store.scanStream(`export-pg/${t.table}`, (line) => {
    const parsed = envelopeOf(line.text);
    if (parsed === null) {
      return;
    }
    const next: HeldLine = {
      digest: rowDigest(parsed.row),
      ref: line.ref,
      exportedAt: parsed.exportedAt,
      order,
    };
    order += 1;
    const text = keyText(keyOf(t.key, parsed.row));
    const was = held.get(text);
    if (was === undefined || newer(next, was)) {
      held.set(text, next);
    }
  });
  if (!scanned.ok) {
    return { ok: false, error: `${scanned.error.code}: ${scanned.error.detail}` };
  }
  return { ok: true, value: held };
};

/** The ref of the row's newest line when that line holds this very row, else null (a new key or changed content); the key is the one the PG adapter read. */
export const heldRef = (held: HeldLines, row: PgRow): ExportLine['ref'] | null => {
  const line = held.get(keyText(row.key));
  return line !== undefined && line.digest === rowDigest(row.row) ? line.ref : null;
};
