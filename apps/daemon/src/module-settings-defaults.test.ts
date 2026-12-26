// @layer module. TS-MOD-19: every registered module's settings schema parses `{}` to a value that parses to itself, so the daemon starts with no config file; read from MODULES and planted modules.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule, type DaemonModule } from './define-module.ts';
import { settingsWithoutDefaults } from './module-settings-defaults.ts';
import { MODULES } from './modules.ts';

const planted = (name: string, settings: z.ZodType): DaemonModule =>
  defineModule({
    name,
    dependsOn: [],
    settings,
    optional: false,
    register: async () => Promise.resolve({}),
  });

describe('fitness: module settings parse {}', () => {
  it('every module of modules.ts parses {}, every module read', () => {
    // A registry read empty would pass vacuously: the start-critical modules are known members.
    expect(MODULES.map((module) => module.name)).toEqual(
      expect.arrayContaining(['status', 'settings', 'trade', 'hub']),
    );
    expect(settingsWithoutDefaults(MODULES)).toEqual([]);
  });

  it('a required field and a required nested section are named, defaults and an empty strict object pass', () => {
    const modules = [
      planted('needs-key', z.strictObject({ key: z.string() })),
      planted(
        'needs-nested',
        z.strictObject({ limits: z.strictObject({ max: z.int() }), on: z.boolean().default(true) }),
      ),
      planted('has-defaults', z.strictObject({ on: z.boolean().default(true) })),
      // zod 4 returns a `.default(...)` value as given, unparsed, so the section's own parse never runs on it: here
      // the trim. (A `.default({})` under inner defaults is the same case, but its type refuses `{}` at compile time.)
      planted(
        'unparsed-default',
        z.strictObject({
          limits: z
            .strictObject({ label: z.string().transform((text) => text.trim()) })
            .default({ label: ' padded ' }),
        }),
      ),
      planted(
        'prefault',
        z.strictObject({ limits: z.strictObject({ max: z.int().default(5) }).prefault({}) }),
      ),
      planted('empty', z.strictObject({})),
    ];

    expect(settingsWithoutDefaults(modules)).toEqual([
      'TS-MOD-19: needs-key settings refuse {} at key. Fix: give every field a .default(...)',
      'TS-MOD-19: needs-nested settings refuse {} at limits. Fix: give every field a .default(...)',
      'TS-MOD-19: unparsed-default settings parse {} to a value that parses to another. Fix: .prefault({}) for a nested section, so its own defaults run',
    ]);
  });
});
