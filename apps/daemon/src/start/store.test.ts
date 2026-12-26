// @layer unit. The store's held logger (a refusal line of the open reaches the daemon log): lines before attach are held in order, then forwarded, past the hold bound counted.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule } from '../define-module.ts';
import {
  createStoreLog,
  readSettings,
  settingsSchemasOf,
  storeCloserOf,
  unknownSettingsKeys,
} from './store.ts';

const MODULES = [
  defineModule({
    name: 'mod',
    dependsOn: [],
    optional: true,
    settings: z.strictObject({ n: z.int().exactOptional() }),
    register: async () => Promise.resolve({}),
  }),
] as const;

describe('read settings (S5 R22, R23, TS-MOD-19)', () => {
  it('a newer unknown key in daemon and in a module section is named and kept out of the module, never refused', () => {
    const doc = { v: 1, daemon: { port: 17861, future: true }, mod: { n: 2, newer: 'x' } } as const;

    const read = readSettings('data', doc, MODULES);

    expect(read).toEqual({
      ok: true,
      value: { port: 17861, modules: new Map([['mod', { n: 2 }]]) },
    });
    expect(unknownSettingsKeys(doc, MODULES)).toEqual(['daemon.future', 'mod.newer']);
    expect(MODULES[0].settings.parse(read.ok ? read.value.modules.get('mod') : null)).toEqual({
      n: 2,
    });
  });

  it('a module gets its section as the file holds it, so a transforming schema parses once and starts', () => {
    const settings = z.strictObject({ limit: z.string().default('5').transform(Number) });
    const modules = [{ ...MODULES[0], settings }];
    const doc = { v: 1, mod: { limit: '7', newer: 1 } } as const;

    const read = readSettings('data', doc, modules);
    const handed = read.ok ? read.value.modules.get('mod') : null;

    expect(handed).toEqual({ limit: '7' });
    expect(settings.parse(handed)).toEqual({ limit: 7 });
    expect(unknownSettingsKeys(doc, modules)).toEqual(['mod.newer']);
  });

  it('a known field of the wrong type still refuses, beside an unknown key too', () => {
    const port = readSettings('data', { v: 1, daemon: { port: 'x', future: 1 } }, MODULES);
    const n = readSettings('data', { v: 1, mod: { n: 1.5 } }, MODULES);

    expect(port).toMatchObject({ ok: false, error: { reason: 'settings' } });
    expect(port.ok ? '' : port.error.detail).toMatch(/daemon\.port/);
    expect(n.ok ? '' : n.error.detail).toMatch(/mod\.n/);
  });
});

type Seen = [level: string, obj: object, msg: string];

const sink = (seen: Seen[]) => ({
  info: (obj: object, msg: string) => seen.push(['info', obj, msg]),
  warn: (obj: object, msg: string) => seen.push(['warn', obj, msg]),
  error: (obj: object, msg: string) => seen.push(['error', obj, msg]),
});

describe('store log', () => {
  it('holds the lines logged before attach and hands them over in order, then logs straight through', () => {
    const log = createStoreLog();
    const seen: Seen[] = [];

    log.logger.error({ path: 'settings.json' }, 'settings file refused');
    log.logger.info({ module: 'price' }, 'applied');
    expect(seen).toEqual([]);
    log.attach(sink(seen));
    log.logger.warn({}, 'after');

    expect(seen).toEqual([
      ['error', { path: 'settings.json' }, 'settings file refused'],
      ['info', { module: 'price' }, 'applied'],
      ['warn', {}, 'after'],
    ]);
  });

  it('past 100 held lines the rest are counted and the count is logged at attach', () => {
    const log = createStoreLog();
    const seen: Seen[] = [];

    for (let n = 0; n < 103; n += 1) {
      log.logger.info({ n }, 'line');
    }
    log.attach(sink(seen));

    expect(seen).toHaveLength(101);
    expect(seen.at(99)).toEqual(['info', { n: 99 }, 'line']);
    expect(seen.at(-1)).toEqual([
      'warn',
      { dropped: 3 },
      'store lines dropped before the daemon log opened',
    ]);
  });
});

describe('store closer (S7 R8, AC29)', () => {
  it('carries the 30000 ms store bound and logs the close duration once it resolves, and once it throws', async () => {
    const seen: Seen[] = [];
    const clock = { now: 100 };
    const mono = { monoMs: () => clock.now };
    const closer = storeCloserOf(
      { what: 'store poe1', clock: mono, logger: sink(seen) },
      async () => {
        clock.now += 2500;
        return Promise.resolve();
      },
    );
    const failing = storeCloserOf({ what: 'store', clock: mono, logger: sink(seen) }, async () => {
      clock.now += 40;
      return Promise.reject(new Error('flush failed'));
    });

    await closer.close();
    await expect(failing.close()).rejects.toThrow('flush failed');

    expect(closer).toMatchObject({ what: 'store poe1', boundMs: 30_000, outsideBudget: true });
    expect(seen).toEqual([
      ['info', { durationMs: 2500, outcome: 'closed' }, 'store closed'],
      ['info', { durationMs: 40, outcome: 'threw' }, 'store closed'],
    ]);
  });
});

describe('settingsSchemasOf', () => {
  it('lists daemon first, then each module in registry order, then plugins (S48), each with its own schema', () => {
    const second = { ...MODULES[0], name: 'second', settings: z.strictObject({}) };
    const modules = [MODULES[0], second];

    const schemas = settingsSchemasOf(modules);

    expect([...schemas.keys()]).toEqual(['daemon', 'mod', 'second', 'plugins']);
    expect(schemas.get('mod')).toBe(MODULES[0].settings);
    expect(schemas.get('second')).toBe(second.settings);
    expect(schemas.get('daemon')?.safeParse({ port: 80 }).success).toBe(false);
    expect(schemas.get('daemon')?.safeParse({ port: 17860 }).success).toBe(true);
  });
});
