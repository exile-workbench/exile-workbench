// The rows each identity restored (R23), a plugin family's held as saved until its plugin declares it (S48 R23): the bank loads before the plugins register.
import type { Family } from '@exile-workbench/contracts';
import { mergedHistory } from './bank-read.ts';
import type { FamilyTable } from './families.ts';
import { mergeFamily, redeclared } from './limiter-state.ts';
import type { RestoredState } from './restore.ts';
import type { FamilyState } from './snapshot.ts';
import type { BankLog, MonotonicClock, TransportIdentityId } from './types.ts';

type Deps = {
  readonly table: FamilyTable;
  readonly log: BankLog;
  readonly mono: MonotonicClock;
};

/** An identity's rows its limiters start from. */
type UsableRows = {
  readonly families: ReadonlyMap<Family, FamilyState>;
  readonly history: FamilyState | null;
};

export class RestoredRows {
  readonly #deps: Deps;
  readonly #families = new Map<TransportIdentityId, Map<Family, FamilyState>>();
  readonly #undeclared = new Map<TransportIdentityId, Map<Family, FamilyState>>();
  readonly #histories = new Map<TransportIdentityId, FamilyState>();

  constructor(deps: Deps) {
    this.#deps = deps;
  }

  install(id: TransportIdentityId, { families, history }: RestoredState): void {
    this.#families.set(id, new Map());
    this.#undeclared.set(id, new Map(families));
    if (history !== null) {
      this.#histories.set(id, history);
    }
    this.#takeDeclared(id);
  }

  /** What a limiter observed while the snapshot was unread joins its family's row (R12). */
  mergeRow(id: TransportIdentityId, family: Family, live: FamilyState): void {
    const row = this.of(id)?.families.get(family);
    const seeds = this.#deps.table.seedWindowsFor(family);
    this.#families.get(id)?.set(family, mergeFamily(row, live, seeds));
  }

  /** As `mergeRow`, for the history of the identity's account (R9). */
  mergeHistory(id: TransportIdentityId, live: FamilyState): void {
    const merged = mergedHistory([this.#histories.get(id) ?? null, live]);
    if (merged !== undefined) {
      this.#histories.set(id, merged);
    }
  }

  of(id: TransportIdentityId): UsableRows | undefined {
    this.#takeDeclared(id);
    const families = this.#families.get(id);
    return families && { families, history: this.#histories.get(id) ?? null };
  }
  /** The rows still waiting: saved as restored, no limiter made of them. */
  undeclared(id: TransportIdentityId): ReadonlyMap<Family, FamilyState> {
    return this.#undeclared.get(id) ?? new Map<Family, FamilyState>();
  }

  // Each waiting row whose family is declared by now goes, once, under its declared window.
  #takeDeclared(id: TransportIdentityId): void {
    const { table, log, mono } = this.#deps;
    const waiting = this.#undeclared.get(id);
    for (const [family, saved] of waiting ?? []) {
      if (table.has(family)) {
        const row = redeclared(family, saved, { table, identity: id, log, nowMs: mono.now() });
        this.#families.get(id)?.set(family, row);
        waiting?.delete(family);
      }
    }
  }
}
