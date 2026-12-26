// exchangeWarnings (S8 R25, R26, S17 R13): the warnings of a priced exchange line, in the order EXCHANGE_WARNING_ORDER names.
import { stackWarning, type NinjaPriceTable } from '@exile-workbench/contracts';

type Spike = NonNullable<NinjaPriceTable['lines'][string]['spike']>;
type Core = NonNullable<NinjaPriceTable['core']>;

type WarningsInput = {
  readonly refName: string;
  /** The line's price in divines (R25). */
  readonly divine: number;
  readonly thin: boolean;
  readonly spike?: Spike;
  /** S17 R13: the table's guarded core rates, absent when none was guarded. */
  readonly core?: Core;
  readonly stackSize: number | null;
};

/** R25, R26 and S17 R13: the exchange line, the thin line, the spike guard line, the core-rate lines, the stack line. */
export const EXCHANGE_WARNING_ORDER = ['exchange', 'thin', 'spike', 'core', 'stack'] as const;

type WarningKind = (typeof EXCHANGE_WARNING_ORDER)[number];

/** A stack size of 1, null, 0, negative or not finite is no stack (R25). */
export const isStack = (size: number | null): size is number =>
  size !== null && Number.isFinite(size) && size > 1;

/** S17 R13: one line per guarded rate, chaos before exalted. */
const coreWarnings = (core: Core | undefined): string[] =>
  (['chaos', 'exalted'] as const).flatMap((rate) => {
    const guard = core?.[rate];
    if (guard === undefined) {
      return [];
    }
    const side = guard.raw > guard.bound ? 'highest' : 'lowest';
    return [
      `sudden rate jump: poe.ninja's ${rate} per divine is ${String(guard.raw / guard.bound)} times its ${side} in the last 6 updates, so that ${side} is used`,
    ];
  });

const warningsOf = (kind: WarningKind, input: WarningsInput): string[] => {
  switch (kind) {
    case 'exchange':
      return [
        `price from poe.ninja's currency exchange, no trade search: ${input.refName} at ${String(input.divine)} divine`,
      ];
    case 'thin':
      return input.thin
        ? [
            'rarely traded: poe.ninja saw less than one traded at this price, so it may not sell there',
          ]
        : [];
    case 'spike':
      return input.spike === undefined
        ? []
        : [
            `sudden price jump: poe.ninja's price is ${String(input.spike.raw / input.spike.dearest)} times its highest in the last 6 updates, so that highest is used`,
          ];
    case 'core':
      return coreWarnings(input.core);
    case 'stack':
      return isStack(input.stackSize) ? [stackWarning(input.stackSize)] : [];
  }
};

export const exchangeWarnings = (input: WarningsInput): string[] =>
  EXCHANGE_WARNING_ORDER.flatMap((kind) => warningsOf(kind, input));
