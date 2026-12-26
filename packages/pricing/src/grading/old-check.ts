// The old pricer's exported check (S18 R19): a port of the old audit's parsePoe2Check (`audit:700-770`) over one `agent_price_items` row, never throwing.
import { parseJsonText } from '@exile-workbench/contracts';
import { toChaos, type CheckRates } from './convert.ts';

export type OldCheck = {
  readonly id: number;
  readonly ts: number;
  readonly league: string | null;
  readonly category: string;
  readonly key: string | null;
  readonly item: string;
  readonly purpose: string | null;
  readonly listingId: string | null;
  readonly note: string | null;
  /** The row's HTTP `status` column (200 for an answered check). */
  readonly httpStatus: number | null;
  /** The row's `answer_status`. */
  readonly status: string | null;
  readonly replay: boolean;
  readonly low: number | null;
  readonly rates: CheckRates | null;
};

type Obj = Readonly<Record<string, unknown>>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') {
    return null;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const jsonOf = (text: unknown): unknown => {
  if (typeof text !== 'string') {
    return null;
  }
  const parsed = parseJsonText(text);
  return parsed.ok ? parsed.value : null;
};

const FRAME_RARITY = ['Normal', 'Magic', 'Rare', 'Unique'] as const;

/** `audit:705-709`: rarity, name, base and item level, any part unknown = no key. */
const poe2ItemKey = (parts: {
  readonly rarity: string | null;
  readonly name: string | null;
  readonly base: string | null;
  readonly ilvl: unknown;
}): string | null => {
  const { rarity, name, base } = parts;
  const lvl = numOf(parts.ilvl);
  if (rarity === null || rarity === '' || base === null || base === '' || lvl === null) {
    return null;
  }
  return [rarity, name ?? '', base, String(lvl)].join('\u0000');
};

const innerItem = (json: unknown): Obj | null => {
  if (!isObj(json)) {
    return null;
  }
  return isObj(json['item']) ? json['item'] : json;
};

/** `audit:714-723`: the key of a trade item JSON, a magic item none. */
const poe2JsonKey = (json: unknown): string | null => {
  const item = innerItem(json);
  if (item === null) {
    return null;
  }
  const frame = numOf(item['frameType']);
  const rarity = str(item['rarity']) ?? (frame === null ? null : (FRAME_RARITY[frame] ?? null));
  if (rarity === 'Magic') {
    return null;
  }
  return poe2ItemKey({
    rarity,
    name: str(item['name']) ?? '',
    base: str(item['baseType']),
    ilvl: item['ilvl'],
  });
};

/** `audit:730-734`: a JSON item's first property kind line, `[Ring|Rings]` read as `Rings`. */
const jsonKind = (item: Obj | null): string | null => {
  const props = item === null ? null : item['properties'];
  const first: unknown = Array.isArray(props) ? props[0] : null;
  const name = isObj(first) ? str(first['name']) : null;
  if (name === null || name === '') {
    return null;
  }
  // `[Ring|Rings]` reads its text after the first bar, `[a]` reads `a`.
  const kind = name
    .split('[')
    .map((piece, i) => {
      const close = piece.indexOf(']');
      if (i === 0 || close < 0) {
        return i === 0 ? piece : `[${piece}`;
      }
      const inner = piece.slice(0, close);
      return inner.slice(inner.indexOf('|') + 1) + piece.slice(close + 1);
    })
    .join('')
    .trim();
  return kind === '' ? null : kind;
};

type TextParts = {
  readonly key: string | null;
  readonly item: string;
  readonly cls: string | null;
};

/** `audit:740-751`: the key and name of an item text. */
const textParts = (lines: readonly string[]): TextParts => {
  const cls = lines
    .map((l) => /^Item Class: (.+)$/.exec(l)?.[1]?.trim())
    .find((c) => c !== undefined);
  const r = lines.findIndex((l) => l.startsWith('Rarity: '));
  const rarity = r >= 0 ? (lines[r] ?? '').slice('Rarity: '.length).trim() : null;
  const ilvl = lines
    .map((l) => /^Item Level: (\d+)/.exec(l.trim())?.[1])
    .find((v) => v !== undefined);
  const l1 = lines[r + 1]?.trim();
  const l2 = lines[r + 2]?.trim();
  const named =
    (rarity === 'Rare' || rarity === 'Unique') && l2 !== undefined && !l2.startsWith('--');
  if (r < 0) {
    return { key: null, item: '', cls: cls ?? null };
  }
  // Rare or unique: a name line, then the base. Normal or unidentified: the base alone. Magic: no key.
  const parts = named
    ? { rarity, name: l1 ?? null, base: l2, ilvl }
    : { rarity, name: '', base: l1 ?? null, ilvl };
  const key = rarity === 'Magic' ? null : poe2ItemKey(parts);
  const item = named ? [l1 ?? '', l2].join(' ') : (l1 ?? '');
  return { key, item: item.trim(), cls: cls ?? null };
};

type FormParts = {
  readonly key: string | null;
  readonly item: string;
  readonly kind: string | null;
  readonly listingId: string | null;
};

/** `audit:752-760`: the JSON form `item: { shape, listing | item }`, a trade2 row naming its listing. */
const formParts = (form: Obj): FormParts => {
  const shape = form['shape'];
  const listing = isObj(form['listing']) ? form['listing'] : null;
  const character = shape === 'character' && isObj(form['item']) ? form['item'] : null;
  const jsonItem = shape === 'trade2' ? listing : character;
  const inner = innerItem(jsonItem);
  const id = shape === 'trade2' && listing !== null ? str(listing['id']) : null;
  const item =
    inner === null
      ? ''
      : `${str(inner['name']) ?? ''} ${str(inner['baseType']) ?? str(inner['typeLine']) ?? ''}`.trim();
  return {
    key: jsonItem === null ? null : poe2JsonKey(jsonItem),
    item,
    kind: jsonKind(inner),
    listingId: id === '' ? null : id,
  };
};

const ratesOf = (answer: unknown): CheckRates | null => {
  const rates = isObj(answer) && isObj(answer['rates']) ? answer['rates'] : null;
  if (rates === null) {
    return null;
  }
  return {
    divine: numOf(rates['divine']) ?? Number.NaN,
    exalted: numOf(rates['exalted']) ?? Number.NaN,
  };
};

const lowOf = (row: Obj, answer: unknown, rates: CheckRates | null): number | null => {
  const price = isObj(answer) && isObj(answer['price']) ? answer['price'] : null;
  if (row['answer_status'] !== 'ok' || price === null || rates === null) {
    return null;
  }
  return toChaos(numOf(price['amount']), str(price['currency']), rates);
};

const itemOf = (
  request: unknown,
): { readonly parts: TextParts | FormParts; readonly note: string | null } => {
  const text = isObj(request) ? str(request['itemText']) : null;
  if (text !== null) {
    const lines = text.split(/\r?\n/);
    const note = lines.map((l) => /^Note: (~.*)$/.exec(l.trim())?.[1]).find((n) => n !== undefined);
    return { parts: textParts(lines), note: note ?? null };
  }
  const form = isObj(request) && isObj(request['item']) ? request['item'] : null;
  return {
    parts: form === null ? { key: null, item: '', cls: null } : formParts(form),
    note: null,
  };
};

/** One exported row, null only when it is no object with a numeric `id` and `created_at`. */
export const parseOldCheck = (row: unknown): OldCheck | null => {
  if (!isObj(row) || typeof row['id'] !== 'number' || typeof row['created_at'] !== 'number') {
    return null;
  }
  const request = jsonOf(row['request']);
  const answer = jsonOf(row['answer']);
  const { parts, note } = itemOf(request);
  const rates = ratesOf(answer);
  const kind = 'kind' in parts ? parts.kind : null;
  const cls = 'cls' in parts ? parts.cls : null;
  return {
    id: row['id'],
    ts: row['created_at'],
    league: str(row['league']),
    category: cls ?? kind ?? '(no item class)',
    key: parts.key,
    item: parts.item,
    purpose: isObj(request) ? str(request['purpose']) : null,
    listingId: 'listingId' in parts ? parts.listingId : null,
    note,
    httpStatus: numOf(row['status']),
    status: str(row['answer_status']),
    replay: row['replay_of'] !== null && row['replay_of'] !== undefined,
    low: lowOf(row, answer, rates),
    rates,
  };
};
