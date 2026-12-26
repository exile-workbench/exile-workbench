// TS-MOD-19: a module's settings schema parses `{}` to a value that parses to itself, so the daemon starts with no config file and every nested default ran.
import { isDeepStrictEqual } from 'node:util';
import type { DaemonModule } from './define-module.ts';

/** TS-MOD-19: the modules whose settings refuse `{}` (with the first path zod names) or parse it to no fixed point. */
export const settingsWithoutDefaults = (modules: readonly DaemonModule[]): readonly string[] =>
  modules.flatMap((module) => {
    const parsed = module.settings.safeParse({});
    if (parsed.success) {
      // A default zod returns unparsed hides its section's own defaults: the parsed value must be a fixed point.
      const again = module.settings.safeParse(parsed.data);
      return again.success && isDeepStrictEqual(again.data, parsed.data)
        ? []
        : [
            `TS-MOD-19: ${module.name} settings parse {} to a value that parses to another. Fix: .prefault({}) for a nested section, so its own defaults run`,
          ];
    }
    const path = parsed.error.issues[0]?.path.join('.') ?? '';
    return [
      `TS-MOD-19: ${module.name} settings refuse {} at ${path === '' ? '/' : path}. Fix: give every field a .default(...)`,
    ];
  });
