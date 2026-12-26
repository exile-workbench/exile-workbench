// @layer unit. S48 R11, R15 / AC12: Status.plugins is counts only and exact-optional, Status.localModules is gone, and the snapshots the writer demands are the stored ones.
import { describe, expect, it } from 'vitest';
import { m1Status } from '../../fixtures/m1-status.ts';
import {
  demandedSnapshots,
  readStoredSnapshots,
  snapshotDrift,
} from '../../fixtures/write-snapshots.ts';
import { parseStatus } from './status.ts';

describe('Status.plugins', () => {
  it('a status without the member parses, one with four counts parses, a name or error member inside it refuses, localModules refuses, and no snapshot names localModules', () => {
    const status = m1Status();
    const counts = { ready: 1, failed: 0, off: 0, identities: 2 };
    const ok = (plugins: unknown): boolean => parseStatus({ ...status, plugins }).ok;

    expect(Object.hasOwn(status, 'plugins')).toBe(false);
    expect(parseStatus({ ...status, localModules: counts }).ok).toBe(false);
    expect(parseStatus(status).ok).toBe(true);
    expect(ok(counts)).toBe(true);
    expect(ok({ ...counts, name: 'fixture-plugin' })).toBe(false);
    expect(ok({ ...counts, error: 'throws' })).toBe(false);
    expect(ok({ ready: 1, failed: 0, off: 0 })).toBe(false);
    expect(ok({ ...counts, identities: -1 })).toBe(false);

    const stored = readStoredSnapshots();
    const demanded = demandedSnapshots();
    expect(snapshotDrift(demanded, stored)).toEqual([]);
    expect(stored.has('BankIdentitiesAnswer.json')).toBe(true);
    const holding = (member: string) =>
      [...demanded].filter(([, text]) => text.includes(`"${member}"`)).map(([file]) => file);
    expect(holding('localModules')).toEqual([]);
    // GET /v1/status (S34 R10) is Status widened, so its two snapshots hold the member too; GET /v1/plugins names its list.
    expect(holding('plugins')).toEqual([
      'AgentStatusV1.json',
      'AgentStatusV1Partial.json',
      'PluginsAnswer.json',
      'Status.json',
    ]);
  });
});
