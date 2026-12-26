// The plugins' transports seen together (S27 R4, R18, kept by S48 R4): an identity id two plugins claim fails the later one, and their choosers combined, each guarded.
import type { TransportChooser } from '@exile-workbench/trade';
import type { Clock } from '../adapters/clock.ts';
import { broken, type Step } from './attempt.ts';
import { dropped, stopArrived, type ReadyModule } from './plugin-transports.ts';

/** R18: at most one chooser warning per plugin in this span. */
const CHOOSER_WARN_MS = 60_000;

export type ChooserDeps = {
  readonly clock: Pick<Clock, 'monoMs' | 'setTimer'>;
  readonly log: {
    readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void;
  };
};

type Outcome<T extends { readonly parts: ReadyModule | null }> = {
  readonly name: string;
  readonly outcome: Step<T>;
};

/** S27 R4: an identity id an earlier plugin holds fails the later plugin, its arrived parts stopped once. */
export const uniqueIdentities = <T extends { readonly parts: ReadyModule | null }>(
  all: readonly Outcome<T>[],
): ReadonlyMap<string, Step<T>> => {
  const ids = new Set<string>();
  return new Map(
    all.map(({ name, outcome }) => {
      if (!outcome.ok || outcome.value.parts === null) {
        return [name, outcome];
      }
      const own = outcome.value.parts.transports.map((t) => t.identity.id);
      if (own.some((id) => ids.has(id))) {
        stopArrived(outcome.value.parts);
        return [name, broken<T>('transports: identity id repeated')];
      }
      own.forEach((id) => ids.add(id));
      return [name, outcome];
    }),
  );
};

const guardedChooser = (
  name: string,
  chooser: TransportChooser,
  deps: ChooserDeps,
): TransportChooser => {
  const warned: { atMs: number | null } = { atMs: null };
  const warn = (): void => {
    const now = deps.clock.monoMs();
    if (warned.atMs === null || now - warned.atMs >= CHOOSER_WARN_MS) {
      warned.atMs = now;
      deps.log.warn({ plugin: name }, 'plugin.chooser-failed');
    }
  };
  return (request) => {
    const ids: string[] = [];
    try {
      const answer: unknown = chooser(request);
      if (Array.isArray(answer)) {
        const named: readonly unknown[] = answer;
        ids.push(...named.filter((id) => typeof id === 'string'));
      } else {
        // An async chooser answers a promise: its rejection is dropped here, never unhandled.
        dropped(() => answer);
        warn();
      }
    } catch {
      ids.length = 0;
      warn();
    }
    return ids;
  };
};

/** R18, D-S27P-3: the ready plugins' answers concatenated in load order, null with no chooser. */
export const combinedChooser = (
  ready: readonly ReadyModule[],
  deps: ChooserDeps,
): TransportChooser | null => {
  const choosers = ready.flatMap(({ name, chooser }) =>
    chooser === null ? [] : [guardedChooser(name, chooser, deps)],
  );
  return choosers.length === 0
    ? null
    : (request) => choosers.flatMap((chooser) => chooser({ ...request }));
};
