// One identity's incident ring (R12, R13, R30): the newest MAX_BANK_INCIDENTS entries at monotonic instants; S48's plugin families hold at most MAX_PLUGIN_INCIDENTS of them.
import { MAX_BANK_INCIDENTS } from '@exile-workbench/contracts';
import { isPluginFamily } from '@exile-workbench/contracts/plugins';
import type { IncidentState } from './snapshot.ts';

/** S48 review W5: a plugin family's 429s never push the user's own incident history out of the ring. */
export const MAX_PLUGIN_INCIDENTS = 10;

export type IncidentRing = {
  record: (incident: IncidentState) => void;
  /** Entries with `atMs` after `sinceMs`, newest first (the status reads the last 86400000 ms, R30). */
  list: (sinceMs: number) => readonly IncidentState[];
  /** Every kept entry, oldest first (the snapshot encoder's input). */
  entries: () => readonly IncidentState[];
};

const byInstant = (a: IncidentState, b: IncidentState): number => a.atMs - b.atMs;

const ofPlugin = (incident: IncidentState): boolean => isPluginFamily(incident.family);

// The newest plugin entries up to their cap, then the newest of all up to the ring's: sorted by instant.
const trimmed = (all: readonly IncidentState[]): IncidentState[] => {
  const sorted = all.toSorted(byInstant);
  const plugin = sorted.filter(ofPlugin).slice(-MAX_PLUGIN_INCIDENTS);
  return sorted
    .filter((incident) => !ofPlugin(incident) || plugin.includes(incident))
    .slice(-MAX_BANK_INCIDENTS);
};

/** `restored` comes from the incident row (Task 8): sorted by instant and cut as `record` cuts. */
export const createIncidentRing = (restored: readonly IncidentState[] = []): IncidentRing => {
  let kept = trimmed(restored);
  return {
    record: (incident) => {
      kept = trimmed([...kept, incident]);
    },
    list: (sinceMs) => kept.filter((i) => i.atMs > sinceMs).reverse(),
    entries: () => [...kept],
  };
};
