// The agent_price_items mapper (S11 R11, R12, D-S11-3, D-S11-4): an answered old run gives one price_checks row of answer_v 0, every other row a skip reason.
import { createHash } from 'node:crypto';
import { itemHash, parseJsonText, type Game } from '@exile-workbench/contracts';
import { numberOf, textOf, type Mapped, type OldRow } from './types.ts';

/* eslint-disable @typescript-eslint/naming-convention -- S11 R16: the row types carry their table's column names, bound by name in the import op */
/** Every price_checks column but `id`. */
export type CheckRow = Readonly<{
  ts: number;
  kind: 'run';
  run_id: string;
  replay_of: null;
  league: string | null;
  origin: string;
  item_hash: string;
  item_text: string;
  rung0_hash: string | null;
  category: null;
  status: string;
  answer: string;
  answer_v: 0;
  refusal: null;
  searches: number;
  fetches: number;
  rules_v: null;
  own_key: null;
}>;
/* eslint-enable @typescript-eslint/naming-convention -- the column names end with the row types */

const RUN_ID_HEX = 32;
// X20: the old `no_market` is written `no-market` here only.
const statusOf = (status: string | null): string | null => {
  switch (status) {
    case 'ok':
    case 'insufficient_data':
    case 'no-market':
      return status;
    case 'no_market':
      return 'no-market';
    case null:
    default:
      return null;
  }
};

/** The provenance run id of an exported row: the first 32 hex of sha256 of `export-pg:<table>:<id>`, `export-pg:poe1:<table>:<id>` for PoE1 (S36 R5, D-S36-3). */
export const provenanceRunId = (table: string, id: number, game: Game = 'poe2'): string =>
  createHash('sha256')
    .update(`export-pg:${game === 'poe1' ? 'poe1:' : ''}${table}:${String(id)}`)
    .digest('hex')
    .slice(0, RUN_ID_HEX);

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const itemTextOf = (request: string | null): string => {
  const parsed = request === null ? null : parseJsonText(request);
  if (parsed === null || !parsed.ok || !isObject(parsed.value)) {
    return '';
  }
  const text = parsed.value['itemText'];
  return typeof text === 'string' ? text : '';
};

/** R12: an answer whose `rungs` is a non-empty array loses them, any other text stays byte for byte. */
const strippedAnswer = (answer: string): { readonly text: string; readonly stripped: boolean } => {
  const parsed = parseJsonText(answer);
  if (!parsed.ok || !isObject(parsed.value)) {
    return { text: answer, stripped: false };
  }
  const rungs = parsed.value['rungs'];
  if (!Array.isArray(rungs) || rungs.length === 0) {
    return { text: answer, stripped: false };
  }
  return { text: JSON.stringify({ ...parsed.value, rungs: [] }), stripped: true };
};

const skipReason = (row: OldRow): string | null => {
  if (row['status'] !== 200) {
    return 'not-200';
  }
  if (row['replay_of'] !== null && row['replay_of'] !== undefined) {
    return 'replay';
  }
  if (textOf(row, 'answer') === null) {
    return 'no-answer';
  }
  const status = textOf(row, 'answer_status');
  return statusOf(status) !== null ? null : `status:${status ?? 'null'}`;
};

/** R11: one old agent_price_items row, of the game whose run id it gets (S36 R5). */
export const mapCheck = (row: OldRow, game: Game = 'poe2'): Mapped<CheckRow> => {
  const reason = skipReason(row);
  const id = numberOf(row, 'id');
  const ts = numberOf(row, 'created_at');
  const answer = textOf(row, 'answer');
  const status = statusOf(textOf(row, 'answer_status'));
  if (reason !== null || id === null || ts === null || answer === null || status === null) {
    return { kind: 'skip', reason: reason ?? 'not-200' };
  }
  const purpose = textOf(row, 'purpose');
  const itemText = itemTextOf(textOf(row, 'request'));
  const { text, stripped } = strippedAnswer(answer);
  return {
    kind: 'row',
    rungsStripped: stripped,
    row: {
      ts,
      kind: 'run',
      run_id: provenanceRunId('agent_price_items', id, game),
      replay_of: null,
      league: textOf(row, 'league'),
      origin: purpose === null || purpose === '' ? 'unknown' : purpose,
      item_hash: itemHash(itemText),
      item_text: itemText,
      rung0_hash: textOf(row, 'rung0_hash'),
      category: null,
      status,
      answer: text,
      answer_v: 0,
      refusal: null,
      searches: numberOf(row, 'searches') ?? 0,
      fetches: numberOf(row, 'fetches') ?? 0,
      rules_v: null,
      own_key: null,
    },
  };
};
