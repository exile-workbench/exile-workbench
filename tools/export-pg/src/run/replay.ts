// The replay of R7a (S11): one scan of `export-pg/<table>` keeps only the id, ref and exportedAt of each line past the watermark, then the lines are read back by ref and imported in pieces of at most PAGE_ROWS lines and the byte budget, a larger line alone, so memory holds one piece, never the stream.
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { ExportLine, ExportPgStore, OldRow } from '@exile-workbench/store';
import { rowsWithin } from '../pg/pager.ts';
import { PAGE_ROWS } from '../pg/sql.ts';

/** An old row's `id`, null when it has none. */
export const idOf = (row: OldRow): number | null =>
  typeof row['id'] === 'number' ? row['id'] : null;

// R6's envelope, loose so a later member passes.
const EnvelopeSchema = z.looseObject({
  exportedAt: z.number(),
  row: z.record(z.string(), z.json()),
});

/** R6's envelope of one line, null when the line is not one. */
export const envelopeOf = (
  text: string,
): { readonly row: OldRow; readonly exportedAt: number } | null => {
  const parsed = parseJson(text, EnvelopeSchema, 'export-pg line');
  return parsed.ok ? { row: parsed.value.row, exportedAt: parsed.value.exportedAt } : null;
};

type Pending = {
  readonly id: number;
  readonly ref: ExportLine['ref'];
  readonly exportedAt: number;
};

/** One op's worth of replayed lines and the latest exportedAt among them. */
type Piece = { readonly lines: readonly ExportLine[]; readonly exportedAt: number };

type ReplayIo = {
  readonly store: Pick<ExportPgStore, 'scanStream' | 'readLine'>;
  readonly table: string;
  readonly watermarkId: number | null;
  readonly budget: number;
  /** One op over the piece; `refused` ends the table. */
  readonly importPiece: (piece: Piece) => Promise<'ok' | 'refused'>;
};

/** The stream's lines past the watermark, by id: their pointers only, the rows dropped as each line is scanned. */
const pendingOf = async (io: ReplayIo): Promise<Result<readonly Pending[], string>> => {
  const pending: Pending[] = [];
  const scanned = await io.store.scanStream(`export-pg/${io.table}`, (line) => {
    const parsed = envelopeOf(line.text);
    const id = parsed === null ? null : idOf(parsed.row);
    if (parsed !== null && id !== null && (io.watermarkId === null || id > io.watermarkId)) {
      pending.push({ id, ref: line.ref, exportedAt: parsed.exportedAt });
    }
  });
  if (!scanned.ok) {
    return { ok: false, error: `${scanned.error.code}: ${scanned.error.detail}` };
  }
  return { ok: true, value: pending.toSorted((a, b) => a.id - b.id) };
};

/** The piece's lines read back by their refs. */
const readPiece = async (
  io: ReplayIo,
  pending: readonly Pending[],
): Promise<Result<Piece, string>> => {
  const lines: ExportLine[] = [];
  let exportedAt = 0;
  for (const p of pending) {
    const text = await io.store.readLine(p.ref);
    if (!text.ok) {
      return { ok: false, error: `${text.error.code}: ${text.error.detail}` };
    }
    const parsed = envelopeOf(text.value);
    const at = `${p.ref.file}@${String(p.ref.offset)}`;
    if (parsed === null) {
      return { ok: false, error: `${at}: not an export-pg line` };
    }
    // The line read back must be the one scanned: a row is never imported under another line's id.
    const id = idOf(parsed.row);
    if (id !== p.id) {
      return { ok: false, error: `${at}: holds id ${String(id)}, scanned as id ${String(p.id)}` };
    }
    lines.push({ row: parsed.row, ref: p.ref });
    exportedAt = Math.max(exportedAt, p.exportedAt);
  }
  return { ok: true, value: { lines, exportedAt } };
};

/** R7a: every line past the watermark imported once with its existing ref, never appended again; `lastId` is where the page reads start. */
export const replayStream = async (
  io: ReplayIo,
): Promise<Result<{ readonly lastId: number | null; readonly refused: boolean }, string>> => {
  const pending = await pendingOf(io);
  if (!pending.ok) {
    return pending;
  }
  const all = pending.value;
  for (let at = 0; at < all.length;) {
    const window = all.slice(at, at + PAGE_ROWS);
    const n = rowsWithin(
      window.map((p) => ({ bytes: p.ref.length + 1 })),
      io.budget,
    );
    const piece = await readPiece(io, window.slice(0, n));
    if (!piece.ok) {
      return piece;
    }
    if ((await io.importPiece(piece.value)) === 'refused') {
      return { ok: true, value: { lastId: null, refused: true } };
    }
    at += n;
  }
  return { ok: true, value: { lastId: all.at(-1)?.id ?? io.watermarkId, refused: false } };
};
