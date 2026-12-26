// testSettingsFile, testSettingsReader (S16 Task 3): the settingsFile member of a hand-built module context, in memory, no file.
import type { z } from 'zod';
import type { SettingsDoc } from '@exile-workbench/store';
import type { SettingsFile, SettingsFileReader } from './define-module.ts';

const EMPTY_DOC = { v: 1 } as const satisfies SettingsDoc;

/** A reader over a fixed document: what every module but `settings` gets. */
export const testSettingsReader = (
  doc: SettingsDoc = EMPTY_DOC,
  schemas: ReadonlyMap<string, z.ZodType> = new Map(),
): SettingsFileReader => ({ read: () => doc, schemas });

/** The writer in memory: `update` records each call and publishes the section, never refuses. */
export const testSettingsFile = (
  doc: SettingsDoc = EMPTY_DOC,
  schemas: ReadonlyMap<string, z.ZodType> = new Map(),
): SettingsFile & { readonly calls: readonly { section: string; next: unknown }[] } => {
  const state = { doc };
  const calls: { section: string; next: unknown }[] = [];
  return {
    read: () => state.doc,
    schemas,
    calls,
    update: async (section, next) => {
      calls.push({ section, next });
      state.doc = { ...state.doc, [section]: next };
      return Promise.resolve({ ok: true, value: state.doc });
    },
  };
};
