// settings.json (S5 R22, R23): loose module sections, serialized atomic updates, a bad file refused and never rewritten.
import { join } from 'node:path';
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { SettingsError } from '../errors.ts';
import { writeAtomic, type SettingsFs } from './atomic-write.ts';
import { parseLoose, type LooseRefusal } from './loose.ts';

/** `{ v: 1, <module>: {...}, ... }`: every section and member as stored, unknown ones included. */
export type SettingsDoc = { readonly v: 1; readonly [section: string]: unknown };

export type Settings = {
  readonly read: () => SettingsDoc;
  readonly update: (module: string, next: unknown) => Promise<Result<SettingsDoc, SettingsError>>;
};

export type LoadSettingsOptions = {
  readonly dataDir: string;
  readonly schemas: Readonly<Record<string, z.ZodType>>;
  readonly fs: SettingsFs;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

const SETTINGS_FILE = 'settings.json';
const VERSION = 1;

type Section = Readonly<Record<string, unknown>>;

const isSection = (value: unknown): value is Section =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const noop = (): void => {};

const hasOwn = (record: object, key: string): boolean => Object.hasOwn(record, key);

type Refusal = LooseRefusal;

// R22: a section parses loose, its unknown members kept in the file (a rollback start reads a newer one).
const checkSection = (module: string, schema: z.ZodType, value: unknown): Refusal | null => {
  if (!isSection(value)) {
    return { zodPath: module, message: 'a section must be an object' };
  }
  const parsed = parseLoose(module, schema, value);
  return parsed.ok ? null : parsed.error;
};

const checkDoc = (raw: Section, schemas: LoadSettingsOptions['schemas']): Refusal | null => {
  // A file with no `v` (written before S5, or by hand) is read as v 1; a different `v` is refused.
  if (hasOwn(raw, 'v') && raw['v'] !== VERSION) {
    return { zodPath: 'v', message: `expected ${String(VERSION)}` };
  }
  for (const [module, schema] of Object.entries(schemas)) {
    if (hasOwn(raw, module)) {
      const refusal = checkSection(module, schema, raw[module]);
      if (refusal !== null) {
        return refusal;
      }
    }
  }
  return null;
};

const refuse = (
  logger: StoreLogger,
  path: string,
  { zodPath, message }: Refusal,
): Result<never, SettingsError> => {
  logger.error({ path, zodPath }, 'settings file refused');
  const where = zodPath === '' ? '' : ` at ${zodPath}`;
  return { ok: false, error: { code: 'store.settings', detail: `${path}${where}: ${message}` } };
};

/** Reads the file once: absent = `{ v: 1 }`, not JSON or a known field failing = refused (R23). */
const readDoc = (opts: LoadSettingsOptions, path: string): Result<SettingsDoc, SettingsError> => {
  let text: string | null;
  try {
    text = opts.fs.readText(path);
  } catch (error) {
    return refuse(opts.logger, path, {
      zodPath: '',
      message: error instanceof Error ? error.message : String(error),
    });
  }
  if (text === null) {
    return { ok: true, value: { v: VERSION } };
  }
  const json = parseJson(text, z.record(z.string(), z.unknown()), SETTINGS_FILE);
  if (!json.ok) {
    const issue = json.error.issues[0];
    const zodPath = (issue?.path ?? []).map(String).join('.');
    return refuse(opts.logger, path, { zodPath, message: issue?.message ?? 'not a JSON object' });
  }
  const refusal = checkDoc(json.value, opts.schemas);
  return refusal === null
    ? { ok: true, value: { ...json.value, v: VERSION } }
    : refuse(opts.logger, path, refusal);
};

// The members of the old section an update keeps: those the module schema does not know. A schema
// with no object shape names no field, so every old member missing from `next` is kept.
const keptMembers = (schema: z.ZodType, old: unknown, next: Section): Section => {
  if (!isSection(old)) {
    return {};
  }
  const known = new Set(schema instanceof z.ZodObject ? Object.keys(schema.shape) : []);
  return Object.fromEntries(
    Object.entries(old).filter(([key]) => !known.has(key) && !hasOwn(next, key)),
  );
};

const writeRefused = (detail: string): Result<never, SettingsError> => ({
  ok: false,
  error: { code: 'store.write', detail },
});

// A throw inside an update (a member JSON cannot serialize) is that update's `store.write`, never a rejection.
const caughtAsWrite = async (
  { logger, path, module }: { logger: StoreLogger; path: string; module: string },
  run: () => Promise<Result<SettingsDoc, SettingsError>>,
): Promise<Result<SettingsDoc, SettingsError>> => {
  try {
    return await run();
  } catch (error) {
    logger.warn({ path, module }, 'settings update threw');
    return writeRefused(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/** Loads `<dataDir>/settings.json` (S5 R22, R23). Synchronous: the daemon refuses its start on an `Err`. */
export const loadSettings = (opts: LoadSettingsOptions): Result<Settings, SettingsError> => {
  const path = join(opts.dataDir, SETTINGS_FILE);
  const loaded = readDoc(opts, path);
  if (!loaded.ok) {
    return loaded;
  }
  const state = { published: loaded.value, tail: Promise.resolve() };

  const apply = async (
    module: string,
    next: unknown,
  ): Promise<Result<SettingsDoc, SettingsError>> => {
    const schema = module === 'v' ? undefined : opts.schemas[module];
    if (schema === undefined) {
      return {
        ok: false,
        error: { code: 'store.settings', detail: `${path}: no settings schema for ${module}` },
      };
    }
    const refusal = checkSection(module, schema, next);
    if (refusal !== null) {
      const detail = `${path} update refused at ${refusal.zodPath}: ${refusal.message}`;
      return { ok: false, error: { code: 'store.settings', detail } };
    }
    if (!isSection(next)) {
      return {
        ok: false,
        error: { code: 'store.settings', detail: `${path}: ${module} is not an object` },
      };
    }
    const section = { ...next, ...keptMembers(schema, state.published[module], next) };
    const doc: SettingsDoc = { ...state.published, [module]: section, v: VERSION };
    const written = await writeAtomic({
      path,
      text: `${JSON.stringify(doc, null, 2)}\n`,
      fs: opts.fs,
      clocks: opts.clocks,
    });
    if (!written.ok) {
      opts.logger.warn({ path, module }, 'settings update not written');
      return { ok: false, error: { code: 'store.write', detail: written.error } };
    }
    state.published = doc;
    return { ok: true, value: doc };
  };

  return {
    ok: true,
    value: {
      read: () => state.published,
      // R22: one update at a time in call order, each from the document the previous one published.
      update: async (module, next) => {
        const run = state.tail.then(async () =>
          caughtAsWrite({ logger: opts.logger, path, module }, async () => apply(module, next)),
        );
        // The tail never rejects: one failed update must not wedge every later one.
        state.tail = run.then(noop, noop);
        return run;
      },
    },
  };
};
