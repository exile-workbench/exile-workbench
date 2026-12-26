// @layer unit. S48 D-S48-1, R4 (`shape`), R8: a plugin's default export is defineModule's shape with S48's changes, checked before any register runs.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { definePlugin } from './define-plugin.ts';

const register = async (): Promise<object> => Promise.resolve({});
const transports = async (): Promise<object> => Promise.resolve({});

const errorOf = (value: unknown): string => {
  const loaded = definePlugin(value, 'fixture-plugin');
  return loaded.ok ? 'ok' : loaded.error;
};

describe('definePlugin', () => {
  it('takes a register-only and a transports-only plugin with dependsOn and settings defaulted', () => {
    const loaded = definePlugin({ name: 'fixture-plugin', register }, 'fixture-plugin');
    const onlyTransports = definePlugin({ name: 'fixture-plugin', transports }, 'fixture-plugin');

    expect(loaded.ok ? loaded.value.dependsOn : loaded.error).toEqual([]);
    expect(loaded.ok ? loaded.value.settings.safeParse({}).data : loaded.error).toEqual({});
    expect(loaded.ok ? loaded.value.settings.safeParse({ extra: 1 }).success : true).toBe(false);
    expect(loaded.ok && loaded.value.start !== null && loaded.value.transports === null).toBe(true);
    expect(onlyTransports.ok && onlyTransports.value.start === null).toBe(true);
    expect(onlyTransports.ok && onlyTransports.value.transports !== null).toBe(true);
  });

  it('keeps a settings schema that parses {} and its dependsOn of built-in names', () => {
    const settings = z.strictObject({ everyMs: z.int().min(1000).default(60_000) });

    const loaded = definePlugin(
      { name: 'fixture-plugin', dependsOn: ['bank'], settings, register },
      'fixture-plugin',
    );

    expect(loaded.ok ? loaded.value.dependsOn : loaded.error).toEqual(['bank']);
    expect(loaded.ok ? loaded.value.settings.safeParse({}).data : loaded.error).toEqual({
      everyMs: 60_000,
    });
  });

  it('refuses a value that is not the shape, naming the rule', () => {
    expect(errorOf(null)).toBe('shape: the default export is not an object');
    expect(errorOf('fixture-plugin')).toBe('shape: the default export is not an object');
    expect(errorOf({ name: 'acme', register })).toBe(
      'shape: name acme is not the manifest name fixture-plugin',
    );
    expect(errorOf({ name: 'fixture-plugin', register, optional: true })).toMatch(/^shape: /u);
    expect(errorOf({ name: 'fixture-plugin', register, provides: {} })).toMatch(/^shape: /u);
    expect(errorOf({ name: 'fixture-plugin', register: 'run' })).toMatch(/^shape: register/u);
    expect(errorOf({ name: 'fixture-plugin', transports: {} })).toMatch(/^shape: transports/u);
    expect(errorOf({ name: 'fixture-plugin', register, dependsOn: 'bank' })).toMatch(
      /^shape: dependsOn/u,
    );
    expect(errorOf({ name: 'fixture-plugin', register, dependsOn: [1] })).toMatch(
      /^shape: dependsOn/u,
    );
    expect(errorOf({ name: 'fixture-plugin', register, settings: { parse: 1 } })).toMatch(
      /^shape: settings/u,
    );
  });

  it('refuses a settings schema that does not parse {} as settings default (R8)', () => {
    const settings = z.strictObject({ key: z.string() });

    expect(errorOf({ name: 'fixture-plugin', register, settings })).toBe('settings default');
  });
});
