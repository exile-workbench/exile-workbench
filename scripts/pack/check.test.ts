// @layer module. S38 R2, R6, R7, AC4, AC5, AC6, AC13: a part of another commit is named, a planted package names every private module's file, build leftover, data or secret file, local path and owner value and prints none of them, a clean one gives no finding; a package with no licence at all is refused. Planted temp folders only.
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPackage, comparandsOf, ownerValues, privateHashes, staleParts } from './check.mjs';
import { bundledPackages, licenceOf } from './licences.mjs';
import { plantedFolders } from './planted.testing.ts';

const CHECKOUT = 'C:\\Work\\checkout';
const PROFILE = 'C:\\Users\\someone';
const CONTACT = 'owner@example.com';

const plant = plantedFolders();

const settings = JSON.stringify({
  v: 1,
  trade: { contact: CONTACT, ownAccounts: ['Planted#1234'] },
  backup: { dir: 'D:\\Mirror\\ew' },
});

const check = (dir: string) => {
  const owner = plant({
    'data/settings.json': settings,
    'private/src/hidden.ts': 'export const secret = 1;\n',
  });
  return checkPackage({
    dir,
    paths: [
      { kind: 'checkout', value: CHECKOUT },
      { kind: 'profile', value: PROFILE },
      { kind: 'spaced', value: 'C:\\Users\\Some One' },
    ],
    values: ownerValues(join(owner, 'data')) ?? [],
    hashes: privateHashes(owner),
  });
};

describe('the package check', () => {
  it('names every planted file by its kind and shows no value', () => {
    const cases: readonly (readonly [file: string, bytes: string | Buffer, kind: string])[] = [
      ['daemon/a.mjs.map', '{}', 'a source map'],
      ['daemon/settings.json', '{}', 'a settings file'],
      ['daemon/daemon-token', 'x', 'a secret file'],
      ['daemon/poesessid.dpapi', 'x', 'a secret file'],
      ['daemon/.env.local', 'x', 'a secret file'],
      ['daemon/state-poe2.db', 'x', 'a database'],
      ['daemon/State.DB', 'x', 'a database'],
      ['daemon/archive.duckdb', 'x', 'a database'],
      ['daemon/archive.duckdb.wal', 'x', 'a database'],
      ['daemon/data/Settings.JSON', '{}', 'a settings file'],
      ['daemon/build-inputs.json', '{}', 'a build record'],
      ['daemon/daemon.log', 'x', 'a log'],
      ['daemon/.git/config', 'x', 'a git folder'],
      ['daemon/node_modules/a/.git/HEAD', 'x', 'a git folder'],
      [
        'daemon/inline.js',
        '1;\n//# sourceMappingURL=data:application/json;base64,e30=\n',
        'a source map',
      ],
      ['daemon/2026-12-13.jsonl', 'x', 'an archive file'],
      ['daemon/x.test.js', 'x', 'a test file'],
      ['notes.txt', 'x', 'a name outside the layout'],
      ['daemon/private/x.mjs', 'x', 'a file of the private modules'],
      ['daemon/renamed.mjs', 'export const secret = 1;\n', 'a file of the private modules'],
      [
        'daemon/bundle.mjs',
        '// ../../private/src/hidden.ts\nvar secret = 1;\n',
        'a module of the private modules',
      ],
      ['daemon/plain.js', `"${CHECKOUT}\\src"`, 'checkout'],
      ['daemon/escaped.js', JSON.stringify(`${CHECKOUT}\\src`), 'checkout'],
      ['daemon/encoded.js', '"C%3A%5CUsers%5CSome%20One%5Cnotes"', 'spaced'],
      ['daemon/url.js', 'file:///C:/Users/Some%20One/notes', 'spaced'],
      ['daemon/component.js', 'path=C%3A%2FUsers%2FSome%20One', 'spaced'],
      ['daemon/slashes.js', 'file:///c:/work/CHECKOUT/src', 'checkout'],
      [
        'bin/tool.exe',
        Buffer.concat([Buffer.from([0, 255]), Buffer.from(`${PROFILE}\\.cargo`)]),
        'profile',
      ],
      ['bin/wide.exe', Buffer.from(PROFILE, 'utf16le'), 'profile'],
      ['daemon/contact.js', `const c = '${CONTACT}';`, "the user's contact"],
      ['daemon/account.js', 'view-profile/Planted-1234', "the user's account"],
      ['daemon/backup.js', '"D:/Mirror/ew/poe2"', "the user's backup folder"],
    ];
    const found = check(plant(Object.fromEntries(cases.map(([file, bytes]) => [file, bytes]))));

    expect(found).toHaveLength(cases.length);
    for (const [file, , kind] of cases) {
      expect(found).toContainEqual({ file, kind });
    }
    const shown = JSON.stringify(found);
    for (const value of [CONTACT, 'Planted', 'Mirror', 'Work', 'someone']) {
      expect(shown).not.toContain(value);
    }
  });

  it("a clean package gives no finding, a dependency's own private folder and test-like file included", () => {
    const dir = plant({
      'exile-workbench.exe': 'MZ sourceMappingURL=data:',
      'daemon/daemon.mjs':
        '// ../../node_modules/.pnpm/a@1/node_modules/a/private/x.js\nexport {};\n',
      'daemon/node_modules/a/private/x.js': 'module.exports = 1;',
      'daemon/node_modules/a/x.test.js': '1',
      'licenses/apt.txt': 'MIT',
    });
    expect(check(dir)).toEqual([]);
  });

  it('no settings.json and no private folder answer null: nothing was compared', () => {
    const empty = plant({ 'a.txt': 'x' });
    expect(ownerValues(empty)).toBeNull();
    expect(privateHashes(empty)).toBeNull();
  });

  it('S38 AC6: compares with what this PC has and names what it does not have, a settings.json that holds no value among them', () => {
    const none = plant({ 'a.txt': 'x' });
    const settings = plant({ 'settings.json': JSON.stringify({ trade: { contact: CONTACT } }) });
    const unset = plant({ 'settings.json': '{}' });
    const checkout = plant({ 'private/x.ts': 'secret' });
    const [noOwner, noPrivate] = [
      (dir: string) => `your own values: ${dir} holds no settings.json with any`,
      'private modules: no checkout of this repository has a private/ folder',
    ];

    expect(comparandsOf({ ownerData: none, checkouts: [none] }).skipped).toEqual([
      noOwner(none),
      noPrivate,
    ]);
    expect(comparandsOf({ ownerData: unset, checkouts: [none, checkout] })).toMatchObject({
      ...{ values: [], skipped: [noOwner(unset)] },
      hashes: privateHashes(checkout),
    });
    const refused = (ownerData: string, root: string) =>
      comparandsOf({ ownerData, checkouts: [root] }).refusal;
    expect(refused(none, checkout)).toContain('--skip-owner-values');
    expect([refused(none, none), refused(settings, none), refused(settings, checkout)]).toEqual([
      ...[null, null, null],
    ]);
    const all = comparandsOf({ ownerData: settings, checkouts: [checkout] });
    expect([all.values.map(({ value }) => value), all.hashes.size, all.skipped]).toEqual([
      [CONTACT],
      1,
      [],
    ]);
  });
});

describe('the embedded revisions', () => {
  it('names each part built from another commit or from none, and none when all agree', () => {
    const own = 'a'.repeat(40);
    const bundle = (revision: string) => `const build = { revision: "${revision}" };`;
    const dir = plant({
      'daemon/daemon.mjs': bundle(own),
      'resources/app/dist/main.js': bundle('b'.repeat(40)),
      'resources/app/dist/boot.js': 'nothing embedded',
    });
    expect(staleParts(dir, own)).toEqual([
      `resources/app/dist/main.js was built from ${'b'.repeat(40)}, the checkout is ${own}`,
      `resources/app/dist/boot.js was built from no commit, the checkout is ${own}`,
    ]);

    writeFileSync(join(dir, 'resources/app/dist/main.js'), bundle(own));
    writeFileSync(join(dir, 'resources/app/dist/boot.js'), bundle(own));
    expect(staleParts(dir, own)).toEqual([]);
  });
});

describe('licences', () => {
  it('takes the licence files, else the id, and refuses a package with neither', () => {
    const dir = plant({
      'full/LICENSE-MIT': 'mit text',
      'full/COPYING': 'copying text',
      'bare/x.js': '1',
    });
    const pack = (name: string, licence: string | null) => ({
      name,
      version: '1.0.0',
      dir: join(dir, name),
      licence,
    });
    expect(licenceOf(pack('full', 'MIT'))).toContain('copying text\n\nmit text');
    expect(licenceOf(pack('bare', 'ISC'))).toContain('Its manifest says: ISC');
    expect(() => licenceOf(pack('bare', null))).toThrow(
      'bare@1.0.0 names no licence and ships no licence file',
    );
  });

  it("reads the packages a bundle holds from its bundler's comments, scoped ones and repeats once", () => {
    const text = [
      '// ../../node_modules/.pnpm/ws@8.23.1/node_modules/ws/lib/a.js',
      '//#region ../../node_modules/.pnpm/ws@8.23.1/node_modules/ws/lib/b.js',
      '// node_modules/.pnpm/@fastify+error@4/node_modules/@fastify/error/index.js',
      'const url = "node_modules/.pnpm/x/node_modules/not-a-comment/a.js";',
    ].join('\n');
    expect(bundledPackages(text)).toEqual(['ws', '@fastify/error']);
  });
});
