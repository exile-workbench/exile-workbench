// THIRD_PARTY.md as text: every program, vendored fork, npm package, crate, font and data source of the product with its licence and link (S38 R26). A font, a data file or a submodule that parts.mjs does not name is refused. Exports unnamed, renderThirdParty, thirdPartyText.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { byCodeUnit } from './layout.mjs';
import { crates, EXTENSION_START, npmClosure, STARTS, vendorLicence } from './licences.mjs';
import { DATA, FONTS, FORKS, NOTES, PROGRAMS } from './parts.mjs';

/** @typedef {import('./parts.mjs').Part} Part */
/** @typedef {import('./licences.mjs').Package} Package */

const FONT_FILE = /\.(?:ttf|otf|woff2?)$/iu;
const DATA_FOLDERS = Object.freeze([
  'packages/game-data/data/',
  'apps/browser-ext/build/game-data/sources/',
  'scripts/data/',
]);
const PROVENANCE = /\/provenance\.md$/u;

/**
 * What the product holds and parts.mjs does not name: one line each.
 * @param {{ readonly fonts: readonly string[], readonly data: readonly string[], readonly forks: readonly string[] }} held
 * @returns {string[]}
 */
export const unnamed = ({ fonts, data, forks }) => [
  ...fonts
    .filter((file) => !FONTS.some((font) => file.startsWith(font.files)))
    .map((file) => `font ${file}`),
  ...data
    .filter((file) => !DATA.some((source) => source.files.some((path) => file.startsWith(path))))
    .map((file) => `data ${file}`),
  ...forks.filter((name) => !(name in FORKS)).map((name) => `submodule vendor/${name}`),
];

/** @param {string} text */
const cell = (text) => text.replaceAll('|', String.raw`\|`);

/** @param {string} title @param {readonly Part[]} parts */
const table = (title, parts) =>
  [
    `## ${title}`,
    '',
    '| Name | Licence | Use |',
    '| --- | --- | --- |',
    ...parts.map(
      ({ name, licence, link, use }) =>
        `| [${cell(name)}](${link}) | ${cell(licence)} | ${cell(use)} |`,
    ),
    '',
  ].join('\n');

/** @param {string} title @param {readonly Package[]} packs @param {(pack: Package) => string} link */
const packages = (title, packs, link) =>
  [
    `## ${title}`,
    '',
    '| Name | Version | Licence |',
    '| --- | --- | --- |',
    ...packs
      .toSorted((a, b) => byCodeUnit(`${a.name} ${a.version}`, `${b.name} ${b.version}`))
      .map(
        (pack) =>
          `| [${pack.name}](${link(pack)}) | ${pack.version} | ${cell(pack.licence ?? 'its licence file')} |`,
      ),
    '',
  ].join('\n');

/** @param {{ readonly forks: readonly Part[], readonly npm: readonly Package[], readonly crates: readonly Package[] }} found */
export const renderThirdParty = ({ forks, npm, crates: rust }) =>
  [
    '# Third-party parts',
    '',
    'Written by `node scripts/third-party.mjs`; never edited by hand. Exile Workbench itself is MIT (LICENSE).',
    '',
    table('Programs', PROGRAMS),
    table('Vendored projects', forks),
    table(
      'Fonts',
      FONTS.map((font) => (font.shipped ? font : { ...font, name: `${font.name} (not shipped)` })),
    ),
    table('Game data', DATA),
    packages('npm packages', npm, (p) => `https://www.npmjs.com/package/${p.name}/v/${p.version}`),
    packages('Rust crates', rust, (p) => `https://crates.io/crates/${p.name}/${p.version}`),
    '## Notes',
    '',
    ...NOTES.map((note) => `- ${note}`),
    '',
  ].join('\n');

/** @param {string} root @returns {{ name: string, url: string }[]} */
const submodules = (root) =>
  [
    ...readFileSync(join(root, '.gitmodules'), 'utf8').matchAll(
      /path = vendor\/(\S+)\s+url = (\S+?)(?:\.git)?\s/gu,
    ),
  ].map((match) => ({ name: match[1] ?? '', url: match[2] ?? '' }));

/** @param {string} root @param {string} name */
const fontFiles = (root, name) => {
  const dir = join(root, 'vendor', name, 'renderer', 'src', 'assets', 'font');
  return existsSync(dir) ? readdirSync(dir).filter((file) => FONT_FILE.test(file)) : [];
};

/** @param {{ readonly root: string, readonly cargo: string, readonly files: readonly string[] }} job `files` are the tracked ones: a scratch file is no part of the product. */
export const thirdPartyText = ({ root, cargo, files }) => {
  const modules = submodules(root);
  const missing = unnamed({
    fonts: [
      ...modules.flatMap(({ name }) => fontFiles(root, name)),
      ...files.filter((file) => FONT_FILE.test(file)).map((file) => file.split('/').at(-1) ?? ''),
    ],
    data: files.filter(
      (file) => DATA_FOLDERS.some((dir) => file.startsWith(dir)) && !PROVENANCE.test(file),
    ),
    forks: modules.map(({ name }) => name),
  });
  if (missing.length > 0) {
    throw new Error(`scripts/pack/parts.mjs does not name: ${[...new Set(missing)].join(', ')}`);
  }
  return renderThirdParty({
    forks: Object.entries(FORKS).map(([name, use]) => ({
      name: `vendor/${name}`,
      licence: vendorLicence(root, name),
      link: modules.find((entry) => entry.name === name)?.url ?? '',
      use,
    })),
    npm: npmClosure(root, [...STARTS, EXTENSION_START]),
    crates: crates(root, cargo),
  });
};
