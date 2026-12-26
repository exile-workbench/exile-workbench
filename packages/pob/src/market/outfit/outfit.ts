// The run of `outfit`: candidates for every slot from the market, sets of them measured whole, the best ones and the order to buy the best in. It answers what was ready whenever the run ends.
import { DivineSchema, type Result } from '@exile-workbench/contracts';
import type { Refusal } from '../../answers/answer.ts';
import type { Candidate } from '../../measure/measure.ts';
import type { Row } from '../../measure/row.ts';
import { endText } from '../end-text.ts';
import { carriesParts, withParts } from '../second-column.ts';
import { storeListing } from '../shown.ts';
import { SPEND_LIMITS } from '../types.ts';
import { openRun, upgradesOf, type Opened } from '../upgrade-run.ts';
import type { SlotOutcome, UpgradeParts } from '../upgrade-types.ts';
import { SetBook } from './book.ts';
import { createSetMarket, type SetMarket } from './find.ts';
import { orderOf, type BuyOrder } from './order.ts';
import { holdsRefusal, placesOf, slotsOf } from './places.ts';
import { squireHolds } from './rules.ts';
import { searchSets } from './search.ts';
import {
  priceOf,
  setKey,
  type ItemSet,
  type MeasuredSet,
  type MeasureSets,
  type SetItem,
} from './sets.ts';
import type { Dressed, Outfit, OutfitAsk, OutfitItem, OutfitRun, OutfitSet } from './types.ts';

/** Six batches of the search: a state takes about half a second of an engine. */
const MOST_SETS = 144;
const MOST_ORDER_SETS = 60;
/** What the looks of a slot are judged by. */
const LOOK_TOP = 10;

type State = { readonly ended: string | null; readonly done: boolean };

class OutfitSearch {
  readonly #opened: Opened;
  readonly #ask: OutfitAsk;
  readonly #tell: OutfitRun['report'];
  readonly #book: SetBook;
  readonly #startedMs: number;
  #market: SetMarket | null = null;
  #skipped: readonly SlotOutcome[] = [];
  readonly #dressed = new Map<string, Dressed>();
  readonly #handles = new Map<string, Result<string, string>>();
  #tried: readonly ItemSet[] = [];
  #order: BuyOrder | null = null;
  #setsMeasured = 0;
  #stopped: string | null = null;

  constructor(opened: Opened, ask: OutfitAsk, run: OutfitRun) {
    this.#opened = opened;
    this.#ask = ask;
    this.#tell = run.report;
    this.#startedMs = opened.parts.clock.monoMs();
    this.#book = new SetBook({ ask, base: opened.head.base, control: opened.head.control });
  }

  async run(): Promise<Result<Outfit, Refusal>> {
    const { signal } = this.#opened.run;
    let ended: string | null = null;
    try {
      await this.#work();
    } catch (error) {
      ended = endText(signal, error);
      if (ended === null) {
        throw error;
      }
    }
    const [refused, ...others] = this.#outcomes(ended);
    if (refused?.kind === 'refused' && others.every(({ kind }) => kind === 'refused')) {
      return { ok: false, error: refused.refusal };
    }
    await this.#store();
    return { ok: true, value: this.#answer({ ended, done: true }) };
  }

  async #work(): Promise<void> {
    const { run } = this.#opened;
    const book = this.#book;
    const { places, skipped } = await placesOf(this.#opened, this.#ask);
    this.#skipped = skipped;
    this.#market = createSetMarket({
      ...{ opened: this.#opened, places, budget: this.#ask.budget },
      startedMs: this.#startedMs,
      report: () => {
        this.#tell(this.#answer({ ended: null, done: false }));
      },
    });
    await this.#market.run();
    book.take(this.#outcomes(null));
    this.#tried = book.candidates();
    run.step('measuring sets of the found items');
    await searchSets({
      ...{ slots: this.#tried, margins: book.now, budget: this.#ask.budget },
      ...{ known: book.known(), measure: this.#measure, limit: MOST_SETS },
    });
    const [best] = book.chosen();
    if (best !== undefined && best.set.items.length > 1) {
      run.step('measuring the order to buy the best set in');
      this.#order = await orderOf({
        ...{ set: best.set, known: book.known(), limit: MOST_ORDER_SETS },
        ...{ isOk: (set) => book.isStep(set), measure: this.#measure },
      });
    }
    await this.#dress();
  }

  #outcomes(ended: string | null): readonly SlotOutcome[] {
    return [...(this.#market?.outcomes(ended) ?? []), ...this.#skipped];
  }

  async #rowsOf(candidates: readonly Candidate[]): Promise<readonly Row[]> {
    const { ask, parts, run } = this.#opened;
    const measured = await parts.measure({
      ...{ build: ask.build, candidates, signal: run.signal },
      ...(ask.by === undefined ? {} : { by: ask.by }),
    });
    if (!measured.ok) {
      this.#stopped = measured.error.message;
      return [];
    }
    return measured.value.rows;
  }

  readonly #measure: MeasureSets = async (sets) => {
    const rows = await this.#rowsOf(sets.map((items) => this.#book.changedBy(items)));
    const measured = sets.flatMap((items, i) => {
      const row = rows[i];
      return row === undefined || row.status === 'not-measured'
        ? []
        : [this.#book.keep(items, row)];
    });
    this.#setsMeasured += measured.length;
    this.#tell(this.#answer({ ended: null, done: false }));
    this.#opened.run.signal.throwIfAborted();
    return measured;
  };

  /** Each answered set once more with what the worn items can hand over. */
  async #dress(): Promise<void> {
    const book = this.#book;
    const sets = book
      .chosen()
      .map(({ set }) => set)
      .filter(({ items }) => items.some((item) => carriesParts(book.singleOf(item).slot.worn)));
    if (sets.length === 0) {
      return;
    }
    this.#opened.run.step('measuring the sets with the worn runes and anoints');
    const rows = await this.#rowsOf(sets.map(({ items }) => withParts(book.changedBy(items))));
    for (const [i, { items }] of sets.entries()) {
      const row = rows[i];
      const dressed: Dressed =
        row === undefined || row.reason !== null
          ? { kind: 'not-measured', why: row?.reason.message ?? 'no row came back' }
          : { kind: 'measured', row, broken: book.rules.brokenBy(row).map(({ text }) => text) };
      this.#dressed.set(setKey(items), dressed);
    }
  }

  /** The other commands know an item of the answer by its handle. */
  async #store(): Promise<void> {
    const { parts, head } = this.#opened;
    this.#book.take(this.#outcomes(null));
    const sets = this.#book.chosen().map(({ set }) => set);
    const answered = sets.length === 0 ? [this.#book.mostScored()] : sets;
    const items = answered.flatMap((set) => set?.items ?? []);
    await Promise.all(
      items.map(async (item) => {
        const { found, slot } = this.#book.singleOf(item);
        const { listing } = found;
        const look = slot.looks.looks.find(({ listings }) =>
          listings.some(({ id }) => id === listing.id),
        );
        const handle: Result<string, string> =
          look === undefined
            ? { ok: false, error: 'its search is gone' }
            : await storeListing({ game: head.build.game, look, listing }, parts);
        this.#handles.set(listing.id, handle);
      }),
    );
  }

  #answer(state: State): Outfit {
    const book = this.#book;
    const slots = this.#outcomes(state.ended);
    book.take(slots);
    const { budget, hold } = this.#ask;
    const chosen = book.chosen();
    return {
      ...{ budget, hold, capped: book.rules.capped, stopped: this.#stopped },
      squireHeld: squireHolds(this.#opened.head.base),
      found: upgradesOf(this.#opened, slots, state),
      counts: (this.#market?.outcomes(state.ended) ?? []).map(({ slot }) => ({
        ...{ slot, measured: book.countOf(slot) },
        tried: this.#tried.flat().filter((item) => item.slot === slot).length,
      })),
      ...{ missed: this.#market?.missed() ?? [], setsMeasured: this.#setsMeasured },
      sets: chosen.map(({ role, set }): OutfitSet => ({
        ...{ role, ...this.#told(set) },
        dressed: this.#dressed.get(setKey(set.items)) ?? null,
      })),
      broken: chosen.length > 0 ? null : this.#bestBroken(),
      order: this.#orderTold(),
    };
  }

  #told(set: MeasuredSet): Pick<OutfitSet, 'items' | 'price' | 'row'> {
    return {
      ...{ price: priceOf(set.items), row: this.#book.rowOf(set) },
      items: this.#book.inPlace(set.items).map((item) => this.#itemOf(item)),
    };
  }

  #itemOf(item: SetItem): OutfitItem {
    const { found, slot } = this.#book.singleOf(item);
    const { look, listing } = found;
    return {
      ...{ look, listing, slot: item.slot, divine: item.divine, worn: slot.worn },
      handle: this.#handles.get(listing.id) ?? null,
    };
  }

  #bestBroken(): Outfit['broken'] {
    const best = this.#book.mostScored();
    return best === null ? null : { ...this.#told(best), why: best.broken.map(({ text }) => text) };
  }

  #orderTold(): Outfit['order'] {
    const order = this.#order;
    return order === null
      ? null
      : {
          isProven: order.isProven,
          steps: order.steps.map(({ items, after }) => ({
            items: items.map((item) => this.#itemOf(item)),
            ...{ spent: priceOf(after.items), row: this.#book.rowOf(after) },
          })),
        };
  }
}

/** Rejects with the signal's reason only while the build itself is read. */
export const createOutfit =
  (parts: UpgradeParts) =>
  async (ask: OutfitAsk, run: OutfitRun): Promise<Result<Outfit, Refusal>> => {
    const { build, by, budget, later } = ask;
    const opened = await openRun(parts, {
      ask: {
        ...{ build, cap: DivineSchema.parse(budget), must: [], later, top: LOOK_TOP },
        ...(by === undefined ? {} : { by }),
      },
      run: { ...run, report: () => undefined },
      ...{ purpose: 'pob outfit', scope: 'all', limits: SPEND_LIMITS.outfit, slots: [] },
      bySlots: slotsOf(ask),
    });
    if (!opened.ok) {
      return opened;
    }
    const refusal = holdsRefusal(ask.hold, opened.value.head.base);
    return refusal === null
      ? new OutfitSearch(opened.value, ask, run).run()
      : { ok: false, error: refusal };
  };
