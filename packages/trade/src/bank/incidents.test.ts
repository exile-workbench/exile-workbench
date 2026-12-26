// @layer unit. S48 R23 (review W5): a plugin family's incidents are capped apart, so they never push the user's own incident history out of an identity's ring.
import { MAX_BANK_INCIDENTS } from '@exile-workbench/contracts';
import type { Family } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createIncidentRing, MAX_PLUGIN_INCIDENTS } from './incidents.ts';
import type { IncidentState } from './snapshot.ts';

const incident = (family: Family, atMs: number): IncidentState => ({
  atMs,
  kind: '429',
  family,
  origin: family === 'search' ? 'price' : 'plugin.acme',
  gateSec: 60,
  strikes: 1,
  traceId: `t-${String(atMs)}`,
});

describe('incident ring', () => {
  it('60 plugin 429s after 5 owner incidents leave all 5 and keep only the newest plugin ones', () => {
    const ring = createIncidentRing();
    const owner = Array.from({ length: 5 }, (_, i) => incident('search', i + 1));
    for (const one of owner) {
      ring.record(one);
    }

    for (let i = 0; i < 60; i += 1) {
      ring.record(incident('plugin.acme.feed', 100 + i));
    }

    const kept = ring.entries();
    expect(kept.filter((i) => i.family === 'search')).toEqual(owner);
    expect(kept.filter((i) => i.family !== 'search').map((i) => i.atMs)).toEqual(
      Array.from({ length: MAX_PLUGIN_INCIDENTS }, (_, i) => 160 - MAX_PLUGIN_INCIDENTS + i),
    );
    expect(kept.length).toBeLessThanOrEqual(MAX_BANK_INCIDENTS);
  });

  it('a restored ring holding many plugin incidents keeps the ones of the bank itself and the plugin cap', () => {
    const restored = [
      ...Array.from({ length: 45 }, (_, i) => incident('plugin.acme.feed', 100 + i)),
      incident('fetch', 1),
      incident('fetch', 2),
    ];

    const kept = createIncidentRing(restored).entries();

    expect(kept.filter((i) => i.family === 'fetch').map((i) => i.atMs)).toEqual([1, 2]);
    expect(kept.filter((i) => i.family !== 'fetch')).toHaveLength(MAX_PLUGIN_INCIDENTS);
  });

  it('owner incidents alone still keep the newest MAX_BANK_INCIDENTS', () => {
    const ring = createIncidentRing();
    for (let i = 0; i < MAX_BANK_INCIDENTS + 5; i += 1) {
      ring.record(incident('search', i));
    }

    expect(ring.entries().map((i) => i.atMs)).toEqual(
      Array.from({ length: MAX_BANK_INCIDENTS }, (_, i) => i + 5),
    );
  });
});
