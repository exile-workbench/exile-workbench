// @layer e2e. S40 AC6, AC7, AC27, AC28, AC41, AC56: `load` and what follows it on the real PoB, read as a caller reads it.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { fileOf, xmlOf } from './corpus.testkit.ts';
import {
  pobDir,
  sharedPobs,
  toldOutputs,
  withFolder,
  withPobIn,
  wrongOutputs,
} from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();

describe('a text PoB refuses', () => {
  it(
    'is named and the next good build is right',
    async () => {
      await shared.withPob(async (pob) => {
        const good = xmlOf('p2-made-two-sets');
        // It passes every check of the module, and PoB's own Lua fails on a config set with no id.
        const xml = good.replace('<ConfigSet id="1"', '<ConfigSet no="1"');

        const refused = await pob.run('load', { xml });

        expect(refused).toMatchObject({ ok: false, code: 'bad-build' });
        expect(refused.ok ? '' : refused.message).toMatch(
          /does not take build b[0-9a-f]{12}: In '/,
        );
        expect((await pob.answered('builds', {})).text).not.toMatch(/b[0-9a-f]{12}/);
        const id = await pob.made('load', { xml: good });
        expect(await wrongOutputs(pob, id, toldOutputs('p2-made-two-sets'))).toEqual([]);
      });
    },
    POB_MS,
  );
});

describe('passives the tree does not know', () => {
  it(
    'are counted and named',
    async () => {
      await shared.withPob(async (pob) => {
        const { text, data } = await pob.answered('load', { xml: xmlOf('p1-cospri-coc') });

        expect(text).toContain(
          "- 3 passives this PoB's tree does not hold, by id: 65552, 65555, 65561",
        );
        expect(text).toMatch(/- 7 passives PoB knows and did not allocate: .* By id: 8135, /);
        expect(data).toMatchObject({
          left_out: {
            unknownPassives: [65_552, 65_555, 65_561],
            droppedPassives: [8135, 8833, 12_613, 27_929, 42_649, 42_795, 55_114],
          },
        });
      });
    },
    POB_MS,
  );
});

describe('the numbers a file was saved with', () => {
  it(
    'are told where this PoB counts otherwise, and not where it counts the same',
    async () => {
      await shared.withPob(async (pob) => {
        const xml = xmlOf('p2-made-stages');
        const block = 'Path of Building counted other numbers when it saved this build';
        expect((await pob.answered('load', { xml })).text).not.toContain(block);

        const other = xml
          .replace(/(?<=stat="CombinedDPS" value=")[^"]*/, '406505.51256912')
          .replace(/(?<=stat="TotalEHP" value=")[^"]*/, '27450');
        const { text } = await pob.answered('load', { xml: other });

        expect(text).toContain(`${block}:`);
        expect(text).toContain(
          'per second: 406,506, now 732.38\n- Effective hit pool: 27,450, now 821.7\n',
        );
      });
    },
    POB_MS,
  );
});

describe('two orders on one engine', () => {
  it(
    'give equal outputs',
    async () => {
      await withFolder(async (dir) => {
        await withPobIn(dir, async (pob) => {
          const corpus = ['p2-made-two-sets', 'p2-made-stages'] as const;
          const wrong: string[] = [];
          for (const name of [...corpus, ...corpus.toReversed()]) {
            const id = await pob.made('load', { xml: fileOf(name) });
            wrong.push(...(await wrongOutputs(pob, id, toldOutputs(name))));
          }

          expect(wrong).toEqual([]);
          expect(pob.state()).toEqual({
            ...{ alive: { poe1: 0, poe2: 1 }, lastDeath: null },
            cap: { engines: 1, setBy: 'setting' },
          });
        });
      });
    },
    POB_MS,
  );
});

/** Every file under `dir` with its size and the time of its last write. */
const filesUnder = (dir: string): readonly string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => `${path} ${String(statSync(path).size)} ${String(statSync(path).mtimeMs)}`);

describe('writes', () => {
  it(
    'nothing outside the builds folder',
    async () => {
      await withFolder(async (dir) => {
        const file = join(dir, 'A build, Björn.xml');
        writeFileSync(file, xmlOf('p2-made-stages'));
        // `load` and `change` hold their builds and keep the line of them (S43 R10), all else is none of theirs.
        const module = join(dir, 'data', 'pob');
        const [builds, lines] = [join(module, 'builds'), join(module, 'lines')];
        const mayWrite = (line: string): boolean =>
          [builds, lines].some((folder) => line.startsWith(`${folder}\\`));
        const watched = (): readonly string[] => [
          ...filesUnder(pobDir('poe1')),
          ...filesUnder(pobDir('poe2')),
          ...filesUnder(dir).filter((line) => !mayWrite(line)),
        ];
        const before = watched();

        await shared.withPobIn(join(dir, 'data'), async (pob) => {
          const id = await pob.made('load', { file });
          const changes = [
            { kind: 'stage', title: 'Campaign' },
            { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
          ];
          const made = await pob.made('change', { build_id: id, changes });
          await pob.answered('check-config', { build_id: id, only: ['buffOnslaught'] });
          await pob.answered('show', { build_id: made, part: 'items' });
          await pob.answered('stats', { build_id: made });

          expect(new Set(readdirSync(builds))).toEqual(new Set([`${id}.json`, `${made}.json`]));
          expect(readdirSync(lines)).toEqual([expect.stringMatching(/^l[0-9a-f]{12}\.json$/u)]);

          // PoB itself tries one write for this build: it unpacks the table of its timeless jewel.
          expect(pob.writesRefused()).toBe(0);
          await pob.made('load', { xml: xmlOf('p1-ci-winter-orb') });
          expect(pob.writesRefused()).toBe(1);
        });
        expect(watched()).toEqual(before);
      });
    },
    POB_MS,
  );
});

describe('a name with an umlaut', () => {
  it(
    'gives one build and equal outputs from the file and from its export code',
    async () => {
      await withFolder(async (dir) => {
        const xml = xmlOf('p2-made-two-sets').replace('Corpus Band', 'Corpus Bänd – ö');
        const file = join(dir, 'Відьма.xml');
        writeFileSync(file, xml);
        const code = deflateSync(readFileSync(file)).toString('base64url');

        await shared.withPobIn(join(dir, 'data'), async (pob) => {
          const fromFile = await pob.made('load', { file });
          const want = toldOutputs('p2-made-two-sets');

          expect(await wrongOutputs(pob, fromFile, want)).toEqual([]);
          expect(await pob.made('load', { code })).toBe(fromFile);
          const { text } = await pob.answered('show', { build_id: fromFile, part: 'items' });
          expect(text).toContain('Corpus Bänd – ö');
        });
      });
    },
    POB_MS,
  );
});
