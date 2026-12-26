// @layer unit. S15a AC26, R25: the About rows from a Status and the page's origin, and every value a dash before the first answer.
import type { Status } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { aboutRows } from './about-view.ts';

const status = (): Status => ({
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360000,
  ready: true,
  config: { port: 17860, poe2League: 'Standard', accountName: '' },
  session: true,
  store: {
    writable: true,
    lastWriteError: null,
    queued: 0,
    rejected: 0,
    refusedOps: 0,
    tornTails: 0,
    unreadableLines: 0,
    longReads: 0,
    meta: { stored: 0, failed: 0, lastError: null },
    cleanStart: true,
    quickCheck: 'ok',
    path: 'data/workbench.db',
    bytes: 1048576,
    reachable: true,
    checkedAtMs: 1789990030000,
    error: null,
  },
  modules: [],
  workers: [],
  ninja: null,
  liquidity: null,
  budget: null,
  paused: null,
  game: { running: null, reportedAtMs: null },
  contracts: { violations: {} },
});

describe('aboutRows', () => {
  it('the seven rows in order from a Status and the origin, and every value a dash with no answer', () => {
    const base = status();
    expect(aboutRows(base, 'http://127.0.0.1:17860', 'poe2')).toEqual([
      { label: 'Product', value: 'Exile Workbench' },
      { label: 'Daemon version', value: '0.1.0' },
      { label: 'Revision', value: '1638d16', whole: '1638d16' },
      { label: 'PoE2 league', value: 'Standard' },
      { label: 'Daemon port', value: '17860' },
      { label: 'Hub address', value: 'http://127.0.0.1:17860' },
      { label: 'Data file', value: 'workbench.db', whole: 'data/workbench.db' },
    ]);
    expect(
      aboutRows(
        { ...base, store: null, config: { ...base.config, poe2League: '' } },
        'x',
        'poe2',
      ).map((r) => r.value),
    ).toEqual(['Exile Workbench', '0.1.0', '1638d16', '—', '17860', 'x', '—']);
    const empty = aboutRows(null, 'http://127.0.0.1:17860', 'poe2');
    expect(empty.map((r) => r.label)).toEqual([
      'Product',
      'Daemon version',
      'Revision',
      'PoE2 league',
      'Daemon port',
      'Hub address',
      'Data file',
    ]);
    expect(empty.every((r) => r.value === '—')).toBe(true);
  });

  it('a long revision reads its first nine characters and a Windows path its file name', () => {
    const base = status();
    const revision = '5dc13e3106b75a1c33b5f15e8d14dbdaa70f9e60';
    const path = 'C:\\data\\state-poe2.db';
    const rows = aboutRows(
      { ...base, revision, store: base.store === null ? null : { ...base.store, path } },
      'x',
      'poe2',
    );
    expect(rows.filter((r) => r.whole !== undefined)).toEqual([
      { label: 'Revision', value: '5dc13e310', whole: revision },
      { label: 'Data file', value: 'state-poe2.db', whole: path },
    ]);
  });

  it('under PoE1 the league row and the data file are the PoE1 league and the PoE1 store, a dash when either is absent', () => {
    const base = status();
    const poe1 = {
      ...base,
      config: { ...base.config, poe1League: 'Allflame' },
      storePoe1: base.store === null ? null : { ...base.store, path: 'data/state-poe1.db' },
    };
    const rows = aboutRows(poe1, 'x', 'poe1');
    expect(rows.map((r) => r.label)).toContain('PoE1 league');
    expect(rows.map((r) => r.label)).not.toContain('PoE2 league');
    expect(rows.find((r) => r.label === 'PoE1 league')?.value).toBe('Allflame');
    expect(rows.find((r) => r.label === 'Data file')).toEqual({
      label: 'Data file',
      value: 'state-poe1.db',
      whole: 'data/state-poe1.db',
    });
    const absent = aboutRows({ ...base, storePoe1: null }, 'x', 'poe1');
    expect(absent.find((r) => r.label === 'PoE1 league')?.value).toBe('—');
    expect(absent.find((r) => r.label === 'Data file')?.value).toBe('—');
  });
});
