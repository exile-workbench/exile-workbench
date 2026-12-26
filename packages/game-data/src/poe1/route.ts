// The PoE1 rung-0 route (S23 R9, R10, R12, R13): the first refusals, APT's parse, then the old PoE1 order
// (`old: renderer/src/web/price-check/price-suggest/can-suggest.ts:84-169` suggestMode), written new: routePoe1.
import type { Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { AptCore } from '../apt/core.ts';
import { ee2Parse } from '../ee2/parse.ts';
import type { ItemRefusal } from '../rung0/refusals.ts';
import { uniqueCandidates, type UniqueRecord } from '../rung0/unique-candidates.ts';
import { exchangeRecordOf, type Poe1ExchangeRecord } from './exchange.ts';
import { poe1ParseRefusal, refusePoe1Text } from './refusals.ts';

/** The search an item takes; an exact path names what it searches by, `identified` the item's own state. */
type Poe1Route =
  | { readonly kind: 'exchange'; readonly record: Poe1ExchangeRecord }
  | {
      readonly kind: 'exact';
      readonly path:
        | 'unidentified-unique'
        | 'unidentified'
        | 'by-name'
        | 'gem'
        | 'corpse'
        | 'beast'
        | 'viscera'
        | 'base';
      readonly refName: string;
      readonly identified: boolean;
      readonly warnings: readonly string[];
    }
  | { readonly kind: 'ladder' }
  | {
      readonly kind: 'unique-candidates';
      readonly base: string;
      readonly names: readonly string[];
      readonly warnings: readonly string[];
    };

/** What the route reads of APT's parsed item (`apt: renderer/src/parser/ParsedItem.ts`). */
const FactsSchema = z.looseObject({
  rarity: z.string().optional(),
  category: z.string().optional(),
  isUnidentified: z.boolean(),
  itemLevel: z.number().optional(),
  info: z.looseObject({
    refName: z.string(),
    tradeTag: z.string().optional(),
    exchangeable: z.literal(true).optional(),
    unique: z.looseObject({ base: z.string() }).optional(),
  }),
});
type Facts = z.infer<typeof FactsSchema>;

// old: can-suggest.ts:60 EXACT_BY_NAME.
const EXACT_BY_NAME: readonly string[] = Object.freeze(['Forbidden Tome', 'Mercenary Warrant']);
/** APT's one record of every Viscera (`apt: Parser.ts` parseCategoryByHelpText, `items.ndjson` `Viscera`). */
const VISCERA = 'Viscera';
const UNID_BASE_RARITIES: readonly string[] = Object.freeze(['Rare', 'Magic', 'Normal']);
const LADDER_RARITIES: readonly string[] = Object.freeze(['Rare', 'Magic']);

type Routed = Result<Poe1Route, ItemRefusal>;

const exact = (
  path: Extract<Poe1Route, { kind: 'exact' }>['path'],
  facts: Facts,
  o: { readonly refName?: string; readonly warnings?: readonly string[] } = {},
): Routed => ({
  ok: true,
  value: {
    kind: 'exact',
    path,
    refName: o.refName ?? facts.info.refName,
    identified: !facts.isUnidentified,
    warnings: o.warnings ?? [],
  },
});

const notPorted = (facts: Facts): Routed => ({
  ok: false,
  error: {
    reason: 'not-ported',
    error: `item kind not ported: ${facts.rarity ?? 'rarity-less'} ${facts.category ?? 'item'}`,
  },
});

type Request = { readonly itemText: string; readonly unidUnique: string | null };

/** Route (3): an unidentified unique by S6 R17's candidates; an unidentified base by its base; any other one not-ported. */
const unidentified = (facts: Facts, request: Request, uniques: readonly UniqueRecord[]): Routed => {
  if (facts.rarity === 'Unique') {
    const picked = uniqueCandidates(
      {
        base: facts.info.refName,
        category: facts.category ?? 'item',
        unidUnique: request.unidUnique,
      },
      uniques,
    );
    if (!picked.ok) {
      return picked;
    }
    const { value } = picked;
    return value.kind === 'taken'
      ? exact('unidentified-unique', facts, { refName: value.refName, warnings: value.warnings })
      : { ok: true, value };
  }
  return UNID_BASE_RARITIES.includes(facts.rarity ?? '')
    ? exact('unidentified', facts)
    : notPorted(facts);
};

/** Routes (4) to (7a): the kinds one search of their type prices, before the rarity switch. */
const byKind = (facts: Facts): Routed | null => {
  if (EXACT_BY_NAME.includes(facts.info.refName)) {
    return exact('by-name', facts);
  }
  // R10a: a rarity-less Viscera is searched as APT searches it, by its slot category and its modifier.
  if (facts.info.refName === VISCERA) {
    return exact('viscera', facts);
  }
  if (facts.category === 'Gem') {
    return exact('gem', facts);
  }
  if (facts.category === 'Currency' && facts.itemLevel !== undefined) {
    return exact('corpse', facts);
  }
  return facts.category === 'Captured Beast' ? exact('beast', facts) : null;
};

/** Routes (8) to (10): the rarity switch. */
const byRarity = (facts: Facts): Routed => {
  if (LADDER_RARITIES.includes(facts.rarity ?? '')) {
    return { ok: true, value: { kind: 'ladder' } };
  }
  if (facts.rarity === 'Unique') {
    return facts.info.unique === undefined
      ? notPorted(facts)
      : { ok: true, value: { kind: 'ladder' } };
  }
  return facts.rarity === 'Normal' ? exact('base', facts) : notPorted(facts);
};

/**
 * R10 in the old order: a trade tag, then `exchangeable`, before rarity (currency and fragments parse as Normal or
 * rarity-less); then unidentified, the kinds priced by type, and the rarity switch.
 */
export const routePoe1 = (
  core: Pick<AptCore, 'parseClipboard'>,
  request: Request,
  uniques: readonly UniqueRecord[],
): Routed => {
  const refused = refusePoe1Text(request.itemText);
  if (refused !== null) {
    return { ok: false, error: refused };
  }
  const parsed = ee2Parse(core, request.itemText);
  if (!parsed.ok) {
    return { ok: false, error: poe1ParseRefusal(request.itemText, parsed.error) };
  }
  const read = FactsSchema.safeParse(parsed.value);
  if (!read.success) {
    return { ok: false, error: poe1ParseRefusal(request.itemText, 'item.unknown') };
  }
  const facts = read.data;
  if (facts.info.tradeTag !== undefined || facts.info.exchangeable === true) {
    return {
      ok: true,
      value: { kind: 'exchange', record: exchangeRecordOf(request.itemText, facts.info) },
    };
  }
  if (facts.isUnidentified) {
    return unidentified(facts, request, uniques);
  }
  return byKind(facts) ?? byRarity(facts);
};
