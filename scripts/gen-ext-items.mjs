// Records the extension's PoE1 items (apps/browser-ext/build/game-data/sources/game-items.json) from RePoE's exports and the game client's own tables saved in one folder; no build runs it.
// Usage: node scripts/gen-ext-items.mjs <folder with the RAW files> (how to get them: provenance.md beside the output). It also renews the file's sha256 in sources.sha256.json.
// Exit 0 recorded, 1 the inputs do not fit each other, nothing written, 2 did not run (an input missing).
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { readFlavourText } from '../apps/browser-ext/build/game-data/poe2.ts';
import { jsonOf } from '../packages/game-data/build/supplement.ts';
import { recordItems, recordText } from './lib/ext-items-record.mjs';

/** @typedef {import('./lib/ext-items-record.mjs').Raw} Raw */

const GAME_DATA = fileURLToPath(new URL('../apps/browser-ext/build/game-data/', import.meta.url));
const OUT = 'game-items.json';
const POB_FLAVOUR = fileURLToPath(
  new URL('../vendor/pob1/src/Data/FlavourText.lua', import.meta.url),
);
const RAW = Object.freeze({
  bases: 'base_items.min.json',
  mods: 'mods.min.json',
  essences: 'essences.min.json',
  uniques: 'uniques.min.json',
  baseRows: 'BaseItemTypes.json',
  flavour: 'FlavourText.json',
  strings: 'ClientStrings.json',
  packs: 'ItemisedNecropolisPacks.json',
});
// The client holds thousands of each: fewer means an export went wrong, and a short list lights the wrong items.
const FLOOR = Object.freeze({ items: 4000, flavoured: 700, classHelp: 1 });

/** @param {string} text */
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** @param {import('./lib/ext-items-record.mjs').Recorded} recorded */
const defects = (recorded) => {
  const flavoured = recorded.items.filter((i) => i.t.length > 0).length;
  return [
    ...(recorded.items.length < FLOOR.items ? [`${String(recorded.items.length)} items`] : []),
    ...(flavoured < FLOOR.flavoured ? [`${String(flavoured)} items with own text`] : []),
    ...Object.entries(recorded.classHelp)
      .filter(([, lines]) => lines.length < FLOOR.classHelp)
      .map(([name]) => `no client string for the class ${name}`),
  ];
};

/** @param {string} from */
const record = (from) => {
  const missing = [...Object.values(RAW).map((name) => join(from, name)), POB_FLAVOUR].filter(
    (path) => !existsSync(path),
  );
  if (missing.length > 0) {
    console.error(`gen-ext-items: did not run: missing ${missing.join(', ')}`);
    return 2;
  }
  const texts = Object.entries(RAW).map(
    ([key, name]) => /** @type {const} */ ([key, name, readFileSync(join(from, name), 'utf8')]),
  );
  const raw = /** @type {Raw} */ (
    Object.fromEntries(texts.map(([key, , text]) => [key, jsonOf(text)]))
  );
  const known = Object.keys(readFlavourText(readFileSync(POB_FLAVOUR, 'utf8')));
  const recorded = recordItems(raw, known);
  const wrong = defects(recorded);
  if (wrong.length > 0) {
    console.error(`gen-ext-items: nothing written, the export is short: ${wrong.join('; ')}`);
    return 1;
  }
  const text = recordText({
    _meta: {
      generator: 'scripts/gen-ext-items.mjs',
      raw: Object.fromEntries(texts.map(([, name, body]) => [name, sha256(body)])),
    },
    ...recorded,
  });
  const list = join(GAME_DATA, 'sources.sha256.json');
  const sums = /** @type {Record<string, string>} */ (jsonOf(readFileSync(list, 'utf8')));
  writeFileSync(join(GAME_DATA, 'sources', OUT), text);
  writeFileSync(list, `${JSON.stringify({ ...sums, [OUT]: sha256(text) }, null, 2)}\n`);
  console.log(
    `gen-ext-items: recorded ${String(recorded.items.length)} items, ${String(recorded.help.length)} help lines, the flavour of ${String(Object.keys(recorded.uniqueFlavour).length)} uniques`,
  );
  return 0;
};

const [from] = process.argv.slice(2);
if (from === undefined) {
  console.error('gen-ext-items: did not run: name the folder with the raw files');
  process.exitCode = 2;
} else {
  process.exitCode = record(resolve(from));
}
