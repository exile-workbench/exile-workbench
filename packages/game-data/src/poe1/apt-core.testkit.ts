// Test kit of the PoE1 rung-0 tests: the generated APT bundle loaded once per file with its data door, and the item
// fixtures by name (S23). Test code only: nothing in the package imports it.
// eslint-disable-next-line no-restricted-imports -- the kit serves the generated data folder beside the bundle, which is no fixture
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { ensureAptCoreBundle } from '../../build/ensure-apt-bundle.ts';
import { createAptCoreLoader, type AptCore } from '../apt/core.ts';
import { aptDataReader } from '../apt/data-fetch.ts';
import type { GameData } from '../create-game-data.ts';
import { createPoe1GameData } from './create-poe1-game-data.ts';

const readFile = (path: string): Uint8Array | null =>
  existsSync(path) ? new Uint8Array(readFileSync(path)) : null;

/** The APT core over the generated bundle, built when stale (D8). */
export const loadAptCore = async (): Promise<AptCore> => {
  const bundleUrl = await ensureAptCoreBundle();
  return createAptCoreLoader({ bundleUrl, readBytes: aptDataReader(bundleUrl, readFile) })();
};

/** One Ctrl+Alt+C copy of `test/fixtures/poe1/items/` (PROVENANCE.md names its source). */
export const itemText = (name: string): string =>
  readFixture(`packages/game-data/test/fixtures/poe1/items/${name}.txt`);

/** A committed file of the package (`data/poe1/...`), null when absent. */
export const readPackage = (relPath: string): string | null => {
  const bytes = readFile(fileURLToPath(new URL(`../../${relPath}`, import.meta.url)));
  return bytes === null ? null : new TextDecoder().decode(bytes);
};

/** The PoE1 GameData over the generated bundle and the committed tier tables, its log lines kept. */
export const loadPoe1GameData = async (
  log: (line: string) => void = () => undefined,
): Promise<GameData> => {
  const bundleUrl = await ensureAptCoreBundle();
  return createPoe1GameData({
    read: readPackage,
    readBytes: aptDataReader(bundleUrl, readFile),
    bundleUrl,
    log,
  });
};
