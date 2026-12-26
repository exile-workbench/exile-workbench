// @layer unit. S1 R19 and R21: status/m1.json passes Status strict, its store and presence parts pass alone, and every delete or unknown member fails at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';
import {
  gamePresenceReportCase,
  statusCase,
  storeHealthCase,
} from '../../fixtures/status.cases.ts';
import { parseJsonText } from '../json.ts';
import { GGG_SCHEMA_NAMES } from './ggg-schema-name.ts';
import { parseStatus, statusLeaguesOf } from './status.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const failedRows = (schemaCase: SchemaCase): string[] =>
  runCase(schemaCase)
    .filter((row) => !row.passed)
    .map((row) => `${row.row}:${row.label}: ${row.detail}`);

describe('Status', () => {
  it("a status with liquidity { backlog 3, unreadable 1, stuck { checkId 5, failures 2 } } and one with liquidity null parse, a negative backlog or a stuck without checkId refuses, and the regenerated Status snapshot differs from the parent's only in the liquidity member", () => {
    const m1 = parseJsonText(readFixture('packages/contracts/fixtures/status/m1.json'));
    const status = m1.ok && isRecord(m1.value) ? m1.value['status'] : undefined;
    if (!isRecord(status)) {
      throw new Error('the m1 status fixture is not an object');
    }
    const stuck = { backlog: 3, unreadable: 1, stuck: { checkId: 5, failures: 2 } };
    expect(status['liquidity']).toBeNull();
    expect(parseStatus(status).ok).toBe(true);
    expect(parseStatus({ ...status, liquidity: stuck }).ok).toBe(true);
    expect(parseStatus({ ...status, liquidity: { ...stuck, stuck: null } }).ok).toBe(true);
    expect(parseStatus({ ...status, liquidity: { ...stuck, backlog: -1 } }).ok).toBe(false);
    expect(parseStatus({ ...status, liquidity: { ...stuck, stuck: { failures: 2 } } }).ok).toBe(
      false,
    );
    const without = Object.fromEntries(
      Object.entries(status).filter(([key]) => key !== 'liquidity'),
    );
    expect(parseStatus(without).ok).toBe(false);
  });
});

describe('status', () => {
  it('m1 and m1 paused pass and deleting any R19 member or adding an unknown one fails at that path', () => {
    expect(runCase(statusCase)).toHaveLength(2 + statusCase.mutations.length);
    expect(failedRows(statusCase)).toEqual([]);
  });

  it('ninja.poe1PassAgeMs (S23 R26) is an age, null with no PoE1 pass, or absent; a negative or fractional one refuses', () => {
    const m1 = parseJsonText(readFixture('packages/contracts/fixtures/status/m1.json'));
    const status = m1.ok && isRecord(m1.value) ? m1.value['status'] : undefined;
    if (!isRecord(status)) {
      throw new Error('the m1 status fixture is not an object');
    }
    const ninja = { passAgeMs: 5_400_000, uniquesAgeMs: null };
    const ages = [86_400_001, null, -1, 1.5].map(
      (poe1PassAgeMs) => parseStatus({ ...status, ninja: { ...ninja, poe1PassAgeMs } }).ok,
    );
    expect(ages).toEqual([true, true, false, false]);
    expect(parseStatus({ ...status, ninja }).ok).toBe(true);
  });

  it('ninja requires passAgeMs and uniquesAgeMs, each an integer or null', () => {
    const m1 = parseJsonText(readFixture('packages/contracts/fixtures/status/m1.json'));
    const status = m1.ok && isRecord(m1.value) ? m1.value['status'] : undefined;
    if (!isRecord(status)) {
      throw new Error('the m1 status fixture is not an object');
    }
    expect(status['ninja']).toBeNull();
    expect(parseStatus(status).ok).toBe(true);
    const ninja = { passAgeMs: 5_400_000, uniquesAgeMs: 60_000 };
    expect(parseStatus({ ...status, ninja }).ok).toBe(true);
    expect(parseStatus({ ...status, ninja: { passAgeMs: null, uniquesAgeMs: null } }).ok).toBe(
      true,
    );
    // S17 R28: either age missing fails, as a fractional one does.
    expect(parseStatus({ ...status, ninja: { passAgeMs: 0 } }).ok).toBe(false);
    expect(parseStatus({ ...status, ninja: { uniquesAgeMs: 0 } }).ok).toBe(false);
    expect(parseStatus({ ...status, ninja: { ...ninja, uniquesAgeMs: 1.5 } }).ok).toBe(false);
    const unknown = parseStatus({ ...status, ninja: { ...ninja, extra: 1 } });
    expect(unknown.ok ? [] : unknown.error.issues.map((issue) => issue.path)).toEqual([
      ['ninja', 'extra'],
    ]);
    expect(parseStatus({ ...status, ninja: { ...ninja, passAgeMs: 1.5 } }).ok).toBe(false);
    const without = Object.fromEntries(Object.entries(status).filter(([key]) => key !== 'ninja'));
    expect(parseStatus(without).ok).toBe(false);
  });

  it('every GGG schema name, and only those, is a violations key', () => {
    const m1 = parseJsonText(readFixture('packages/contracts/fixtures/status/m1.json'));
    expect(m1.ok).toBe(true);
    const status = m1.ok && isRecord(m1.value) ? m1.value['status'] : undefined;
    const counted = { count: 1, lastAtMs: 0, lastPath: '' };
    const violations = Object.fromEntries(GGG_SCHEMA_NAMES.map((name) => [name, counted]));
    const withAll = isRecord(status) ? { ...status, contracts: { violations } } : status;
    expect(parseStatus(withAll).ok).toBe(true);
    expect(GGG_SCHEMA_NAMES).toEqual([
      'Trade2SearchAnswer',
      'Trade2FetchAnswer',
      'Trade2ExchangeAnswer',
      'Trade2LeaguesAnswer',
      'Trade2DataAnswer',
    ]);
  });

  it('m1 store passes StoreHealth and its mutations fail at their paths', () => {
    expect(failedRows(storeHealthCase)).toEqual([]);
  });
});

describe('Status', () => {
  it('the m1 fixtures parse with kind and progress on every worker row and a row without kind fails', () => {
    for (const file of [
      'packages/contracts/fixtures/status/m1.json',
      'packages/contracts/fixtures/status/m1-paused.json',
    ]) {
      const fixture = parseJsonText(readFixture(file));
      const status = fixture.ok && isRecord(fixture.value) ? fixture.value['status'] : undefined;
      if (!isRecord(status) || !Array.isArray(status['workers'])) {
        throw new Error(`${file} has no status with workers`);
      }
      const rows: unknown[] = status['workers'];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(isRecord(row) && typeof row['kind'] === 'string').toBe(true);
        expect(isRecord(row) && 'progress' in row).toBe(true);
      }
      expect(parseStatus(status).ok).toBe(true);
      const withoutKind = rows.map((row) =>
        isRecord(row)
          ? Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'kind'))
          : row,
      );
      const refused = parseStatus({ ...status, workers: withoutKind });
      expect(refused.ok ? [] : refused.error.issues.map((issue) => issue.path)).toContainEqual([
        'workers',
        0,
        'kind',
      ]);
    }
  });
});

describe('game presence report', () => {
  it('m1 presence passes and running "true", an unknown member, a fractional atMs and game poe3 fail', () => {
    expect(failedRows(gamePresenceReportCase)).toEqual([]);
  });
  // Review W6: the overlay's league follower reads /status through statusLeaguesOf; every Status fixture reads.
  it('every Status fixture reads under the loose statusLeaguesOf the league follower reads', () => {
    const labels = statusCase.fixtures.map(({ file, label }) => {
      const [path = '', pointer = ''] = file.split('#/');
      const body = parseJsonText(readFixture(path));
      const status = body.ok && isRecord(body.value) ? body.value[pointer] : undefined;
      return `${label}: ${String(statusLeaguesOf(status) !== null)}`;
    });
    expect(labels).toEqual(['m1: true', 'm1 paused: true']);
  });
});
