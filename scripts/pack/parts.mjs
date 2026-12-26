// What the product holds that no package manager names, as data: programs, vendored forks, fonts, game data and the notes on licences. third-party.mjs renders them into THIRD_PARTY.md. Exports PROGRAMS, FORKS, FONTS, DATA, NOTES.

/** @typedef {{ readonly name: string, readonly licence: string, readonly link: string, readonly use: string }} Part */

/** @type {readonly Part[]} */
export const PROGRAMS = Object.freeze([
  {
    name: 'Node.js',
    licence: 'MIT and its bundled parts (node.txt)',
    link: 'https://github.com/nodejs/node/blob/main/LICENSE',
    use: 'the daemon runs on it',
  },
  {
    name: 'Electron, with Chromium',
    licence: 'MIT; Chromium: LICENSES.chromium.html',
    link: 'https://github.com/electron/electron/blob/main/LICENSE',
    use: 'the overlay runs on it',
  },
  {
    name: 'libuiohook',
    licence: 'LGPL-3.0-or-later (lgpl-3.0.txt, gpl-3.0.txt)',
    link: 'https://github.com/kwhat/libuiohook',
    use: 'inside uiohook-napi',
  },
  {
    name: 'SQLite',
    licence: 'public domain',
    link: 'https://www.sqlite.org/copyright.html',
    use: 'inside better-sqlite3 and ew-backup.exe',
  },
  {
    name: 'Velopack',
    licence: 'MIT (velopack.txt)',
    link: 'https://github.com/velopack/velopack/blob/master/LICENSE',
    use: 'Update.exe and the installer',
  },
]);

/** The submodules by their folder under vendor/, each with its use; the link is .gitmodules' own, the licence is read from the folder. */
export const FORKS = Object.freeze({
  apt: 'Awakened PoE Trade: the overlay program and its PoE1 pages, patched by patches/apt',
  ee2: 'Exiled Exchange 2: the PoE2 pages, patched by patches/ee2',
  pob1: 'Path of Building: PoE1 tables and the engine of a copy built from source; the installer holds no engine',
  pob2: 'our fork, branch ew, of Path of Building PoE2 (https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2): PoE2 tables and the engine of a copy built from source; the installer holds no engine',
});

/**
 * Every font file of the vendored renderers and of our own tree. `files` is how its file names start.
 * @type {readonly (Part & { readonly files: string, readonly shipped: boolean })[]}
 */
export const FONTS = Object.freeze([
  {
    name: 'Philosopher',
    files: 'philosopher-',
    shipped: true,
    licence: 'OFL-1.1',
    link: 'https://github.com/google/fonts/blob/main/ofl/philosopher/OFL.txt',
    use: 'Cyrillic letters in the overlay, from the package @fontsource/philosopher',
  },
  {
    name: 'Exo 2',
    files: 'Exo2-',
    shipped: true,
    licence: 'OFL-1.1 (exo2.txt)',
    link: 'https://github.com/NDISCOVER/Exo-2.0',
    use: 'the vendored renderers',
  },
  {
    name: 'Font Awesome Free',
    files: 'fa-',
    shipped: true,
    licence: 'CC-BY-4.0, OFL-1.1 and MIT',
    link: 'https://fontawesome.com/license/free',
    use: 'icons, from the package @fortawesome/fontawesome-free',
  },
  {
    name: 'Fontin',
    files: 'Fontin-',
    shipped: true,
    licence: 'exljbris free licence, which forbids distribution',
    link: 'https://www.exljbris.com/eula.html',
    use: 'Latin letters in the vendored renderers',
  },
  {
    name: 'Friz Quadrata',
    files: 'FrizQuadrataITC-',
    shipped: false,
    licence: 'commercial (ParaType, ITC)',
    link: 'https://www.paratype.com/eula',
    use: 'a file of both upstream repositories; our patches load Philosopher in its place',
  },
]);

const GGG = 'no licence given; the content is by Grinding Gear Games';
const POB = 'MIT; the content is by Grinding Gear Games';
const EXTENSION = 'apps/browser-ext/build/game-data/sources/';

/**
 * Where the committed game data comes from. A file belongs to the source one of whose `files` starts its path.
 * @type {readonly (Part & { readonly files: readonly string[] })[]}
 */
export const DATA = Object.freeze([
  {
    name: 'Path of Building',
    files: ['packages/game-data/data/poe1/'],
    licence: POB,
    link: 'https://github.com/PathOfBuildingCommunity/PathOfBuilding',
    use: 'PoE1 modifiers and bases, joined with the stat table of Awakened PoE Trade',
  },
  {
    name: 'Path of Building PoE2',
    files: [
      'packages/game-data/data/poe2/bases.json',
      'packages/game-data/data/poe2/mod-tiers.json',
    ],
    licence: POB,
    link: 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2',
    use: 'PoE2 modifiers and bases, joined with the tables of Exiled Exchange 2',
  },
  {
    name: 'The trade site and the RePoE fork',
    files: [
      'packages/game-data/data/poe2/ee2-supplement',
      'scripts/data/poe2-supplement-sources.json',
    ],
    licence: `the exporter is MIT; ${GGG}`,
    link: 'https://github.com/repoe-fork/repoe',
    use: 'the PoE2 items and stats Exiled Exchange 2 lacks',
  },
  {
    name: 'The trade site',
    files: [`${EXTENSION}stats-fallback.json`, `${EXTENSION}noise-extra.json`],
    licence: GGG,
    link: 'https://www.grindinggear.com/',
    use: 'the stat and name lists of the browser extension',
  },
  {
    name: 'The RePoE fork and the game client',
    files: [`${EXTENSION}game-items.json`],
    licence: `the exporter is MIT, Copyright (c) 2016 brather1ng; ${GGG}`,
    link: 'https://github.com/repoe-fork/repoe',
    use: 'the PoE1 items of the browser extension: the export of the fork and tables of the installed client',
  },
]);

export const NOTES = Object.freeze([
  'The licence texts are in the `licenses` folder of an installed copy: apt.txt, ee2.txt, pob1.txt, pob2.txt, node.txt, npm-packages.txt, rust-crates.txt and the files named above.',
  'uiohook-napi says MIT and contains libuiohook, GNU LGPL 3.0 or later. Its source ships in the npm package, and the addon is a file of its own that can be replaced.',
  'Prices are read live from poe.ninja and the trade site; none of them is part of the product.',
  'Path of Exile is a trademark of Grinding Gear Games. This program is not affiliated with or endorsed by them.',
]);
