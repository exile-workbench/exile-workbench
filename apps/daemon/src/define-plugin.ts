// definePlugin (S48 D-S48-1, ADR-0013): a plugin's default export checked as plugin-api's PluginDefinition, defineModule's shape with S48's changes.
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { PluginContext, PluginHost, PluginTransports } from '@exile-workbench/plugin-api';

/** The plugin context without the settings: the root adds them after its own parse. */
export type PluginBaseContext = Omit<PluginContext<unknown>, 'settings'>;

/** A checked definition, its settings closed over. `start` answers `unknown`: the root checks what came back (R6). */
export type LoadedPlugin = {
  readonly name: string;
  readonly dependsOn: readonly string[];
  readonly settings: z.ZodType;
  readonly start: ((ctx: PluginBaseContext, rawSettings: unknown) => Promise<unknown>) | null;
  readonly transports: ((host: PluginHost) => Promise<PluginTransports>) | null;
};

type AnyFunction = (...args: never[]) => unknown;

const isFunction = (value: unknown): value is AnyFunction => typeof value === 'function';

/**
 * A zod 4 schema of any copy of zod: a plugin bundles its own, so `instanceof` would refuse it. Its `safeParse` is
 * all the root calls.
 */
export const isZodSchema = (value: unknown): value is z.ZodType =>
  typeof value === 'object' &&
  value !== null &&
  '_zod' in value &&
  'safeParse' in value &&
  isFunction(value.safeParse);

const DefinitionSchema = z.strictObject({
  name: z.string().max(64),
  dependsOn: z.array(z.string().max(64)).max(64).exactOptional(),
  settings: z.custom<z.ZodType>(isZodSchema, { error: 'not a zod schema' }).exactOptional(),
  register: z
    .custom<(ctx: PluginContext<unknown>) => Promise<unknown>>(isFunction, {
      error: 'not a function',
    })
    .exactOptional(),
  transports: z
    .custom<(host: PluginHost) => Promise<PluginTransports>>(isFunction, {
      error: 'not a function',
    })
    .exactOptional(),
});

const shapeError = (issues: readonly z.core.$ZodIssue[]): string =>
  `shape: ${issues
    .map(
      (issue) =>
        `${issue.path.length === 0 ? 'the export' : issue.path.join('.')} ${issue.message}`,
    )
    .join('; ')}`;

/**
 * Checks a plugin entry's default export (R4 `shape`, R8 `settings default`) against the manifest's name. A refusal is
 * the row's error text; nothing of the plugin runs here.
 */
export const definePlugin = (
  value: unknown,
  manifestName: string,
): Result<LoadedPlugin, string> => {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, error: 'shape: the default export is not an object' };
  }
  const parsed = DefinitionSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, error: shapeError(parsed.error.issues) };
  }
  const definition = parsed.data;
  if (definition.name !== manifestName) {
    return {
      ok: false,
      error: `shape: name ${definition.name} is not the manifest name ${manifestName}`,
    };
  }
  const settings = definition.settings ?? z.strictObject({});
  if (!settings.safeParse({}).success) {
    return { ok: false, error: 'settings default' };
  }
  const register = definition.register;
  return {
    ok: true,
    value: {
      name: definition.name,
      dependsOn: definition.dependsOn ?? [],
      settings,
      // The root parsed these settings in its settings step: a failure here is a bug, so parse throws.
      start:
        register === undefined
          ? null
          : async (ctx, rawSettings) => register({ ...ctx, settings: settings.parse(rawSettings) }),
      transports: definition.transports ?? null,
    },
  };
};
