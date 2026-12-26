// A PoE1 paid run's parts outside the price module (S23 R20, R27-R29, R34; moved by S28 R4): the stored pass's market, PoB1's
// tier table and APT's body builder, read by the price module and by market-watch's PoE1 cold start.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import {
  poe1PassAge,
  priceExchangePoe1,
  type NinjaView,
  type Poe1RequestBuilder,
  type Poe1TierTable,
  type PricingDeps,
  type PricingInput,
  type RateTable,
} from '@exile-workbench/pricing';
import type { BaseContext, StoredDense } from './define-module.ts';

/** One run's market: the walk's poe.ninja view, its rates and the exchange step. */
export type Market = {
  readonly view: NinjaView;
  readonly rates: RateTable | null;
  readonly priceExchange: PricingDeps['priceExchange'];
  /** ADR-0011's old-pass warning of a PoE1 ladder or exact run (S23 R29); the exchange step words its own. */
  readonly warnings: readonly string[];
};

/** S23 R27-R29, R20: what a PoE1 run reads beyond PoE2's: the stored pass's market, PoB1's tables, APT's body. */
export type Poe1PaidDeps = {
  readonly market: (
    league: LeagueId,
    mode: PricingInput['mode'],
  ) => Result<Market, { readonly reason: 'no-rates'; readonly text: string }>;
  readonly tierTable: () => Poe1TierTable | null;
  readonly request: Poe1RequestBuilder;
};

/** ADR-0011 on a ladder or exact run; the exchange step words its own (priceExchangePoe1). */
const oldPassWarnings = (
  age: ReturnType<typeof poe1PassAge>,
  mode: PricingInput['mode'],
): readonly string[] => (age.kind === 'pass' && mode !== 'exchange' ? age.warnings : []);

/** The league's stored pass, read as an ask (none or an old one marks it wanted, R25), and its age. */
const passOf = (ctx: Pick<BaseContext, 'clock' | 'peers'>, league: LeagueId) => {
  const nowMs = ctx.clock.nowMs();
  const stored = ctx.peers.ninjaPoe1?.asked(league) ?? null;
  const pass = stored?.pass ?? null;
  return { nowMs, stored, pass, age: poe1PassAge(pass?.downloadedMs ?? null, { nowMs, league }) };
};

/**
 * A worker's stored pass, which carries no warning with what it prices (S28, S29 R14): null without one or with one
 * ADR-0011 warns of (24 h).
 */
export const poe1WorkerPass =
  (ctx: Pick<BaseContext, 'clock' | 'peers'>) =>
  (league: LeagueId): StoredDense | null => {
    const { stored, age } = passOf(ctx, league);
    return age.kind === 'none' || age.warnings.length > 0 ? null : stored;
  };

/** S28: a worker's rates, off its stored pass. */
export const poe1WorkerRates =
  (ctx: Pick<BaseContext, 'clock' | 'peers'>) =>
  (league: LeagueId): RateTable | null =>
    poe1WorkerPass(ctx)(league)?.pass.rates ?? null;

/** S23 R27-R29: a PoE1 run's market off the stored pass; with no pass a ladder or exact input refuses no-rates. */
export const poe1MarketOf =
  (ctx: Pick<BaseContext, 'clock' | 'peers'>): Poe1PaidDeps['market'] =>
  (league, mode) => {
    const { nowMs, pass, age } = passOf(ctx, league);
    if (age.kind === 'none' && mode !== 'exchange') {
      return { ok: false, error: { reason: 'no-rates', text: age.ladder.text } };
    }
    const view: NinjaView = {
      kind: 'missing',
      league,
      reason: pass === null ? 'no-pass' : 'disabled',
      fill: 'idle',
      fillWaitMs: null,
      storeReason: null,
    };
    return {
      ok: true,
      value: {
        view,
        rates: pass?.rates ?? null,
        priceExchange: (record) => priceExchangePoe1(record, pass, { nowMs, league }),
        warnings: oldPassWarnings(age, mode),
      },
    };
  };

const NO_BUILDER = 'PoE1 game data did not load';

/** S23 R34's run parts of this context: with no PoE1 game data the tables are null and the builder answers its init error. */
export const poe1RunParts = (
  ctx: Pick<BaseContext, 'gameDataOf' | 'peers' | 'clock'>,
): Poe1PaidDeps => {
  const gameData = ctx.gameDataOf?.('poe1');
  const poe1 = gameData?.ok === true ? gameData.value.poe1 : undefined;
  const error = gameData?.ok === false ? gameData.error : NO_BUILDER;
  return {
    market: poe1MarketOf(ctx),
    tierTable: () => poe1?.tierTable() ?? null,
    request: poe1?.request ?? (() => ({ ok: false, error: { kind: 'not-ported', error } })),
  };
};
