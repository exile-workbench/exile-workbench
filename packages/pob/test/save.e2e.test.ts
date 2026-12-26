// @layer e2e. S43 AC37, AC49, R26, R29b: files `save` wrote, opened by a real PoB that has seen none of their builds, and a file the user's PoB has open.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  withEngine,
  fileOf,
  xmlOf,
} from './corpus.testkit.ts';
import { sharedPobs, withFolder, withPobIn, type Opened } from './pob.testkit.ts';
import { holdOpen } from './hold-open.testkit.ts';
import {
  CHANGED,
  corpusOf,
  itemText,
  madeChanged,
  pathOf,
  REWRITTEN,
  VENDOR,
  type ChangedCase,
} from './saved.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const GAMES = ['poe1', 'poe2'] as const;
/** What stands in for the folders of builds of the two PoBs. */
const foldersIn = (dir: string) =>
  ({ poe1: join(dir, 'Builds of PoE1'), poe2: join(dir, 'Builds of PoE2') }) as const;
const WORDS = 'yes, put the new one over it';
const COMPARED =
  'An engine loaded the saved text: every output equals the one the build was measured at';
const shared = sharedPobs();

type Saved = { readonly path: string; readonly corpus: string; readonly after?: string };

/** The save of a corpus build of the game after its change, held against the record the first `try` on it wrote. */
const changedSaved = async (pob: Opened, wanted: ChangedCase): Promise<Saved> => {
  const id = await madeChanged(pob, wanted);
  const changes = [{ kind: 'config', option: 'enemyIsBoss', value: 'None' }];
  await pob.answered('try', { build_id: id, changes });
  const name = `${wanted.corpus}, changed`;
  const answer = await pob.answered('save', { build_id: id, name });
  expect(answer.text).toContain(COMPARED);
  return { path: pathOf(answer), corpus: wanted.corpus, after: wanted.after };
};

/** Each file as a PoB process reads it that has seen no build of them, against the corpus. */
const wrongFiles = async (game: Game, saved: readonly Saved[]): Promise<readonly string[]> =>
  await withEngine(VENDOR[game], async (ask) => {
    const wrong: string[] = [];
    for (const { path, corpus, after } of saved) {
      const xml = readFileSync(path, 'utf8');
      const { outputs } = measuredOf(await ask({ op: 'measure', xml, changes: [] }));
      const found = outputDifferences(expectedOutputs(corpus, after), outputs);
      wrong.push(...found.map((line) => `${basename(path)}: ${line}`));
    }
    return wrong;
  });

describe('any corpus build saved', () => {
  it.each(GAMES)(
    'reads the corpus numbers in a fresh engine, a changed one too: %s',
    async (game) => {
      await withFolder(async (dir) => {
        const buildsFolders = foldersIn(dir);
        const save = async (pob: Opened): Promise<readonly Saved[]> => {
          const made: Saved[] = [];
          for (const corpus of corpusOf(game)) {
            const id = await pob.made('load', { xml: fileOf(corpus) });
            const path = pathOf(await pob.answered('save', { build_id: id, name: corpus }));
            made.push({ path, corpus });
          }
          for (const wanted of CHANGED[game]) {
            made.push(await changedSaved(pob, wanted));
          }
          return made;
        };
        // Engines of their own, gone before the fresh one starts.
        const saved = await withPobIn(join(dir, 'data'), save, { buildsFolders });

        expect(saved).toHaveLength({ poe1: 10, poe2: 5 }[game]);
        expect(new Set(saved.map(({ path }) => dirname(path)))).toEqual(
          new Set([join(buildsFolders[game], 'Exile Workbench')]),
        );
        expect(await wrongFiles(game, saved)).toEqual([]);
      });
    },
    2 * POB_MS,
  );
});
/** Commands over a folder of builds that holds one file of his, with other bytes than the builds here have. */
const withHisFile = async (use: (pob: Opened, file: string) => Promise<void>): Promise<void> => {
  await withFolder(async (dir) => {
    const buildsFolders = foldersIn(dir);
    const file = join(buildsFolders.poe2, 'His own, Björn.xml');
    mkdirSync(dirname(file));
    writeFileSync(file, xmlOf('p2-made-stages'));
    await shared.withPobIn(join(dir, 'data'), async (pob) => use(pob, file), { buildsFolders });
  });
};
describe('a line PoB rewrote', () => {
  it(
    'is named in the refusal and the answer of save',
    async () => {
      await withHisFile(async (pob, file) => {
        const id = await madeChanged(pob, REWRITTEN.changed);

        const refused = await pob.run('save', { build_id: id, file });

        expect(refused).toMatchObject({ ok: false, code: 'own-file' });
        const answer = await pob.answered('save', { build_id: id, name: 'fire' });
        for (const row of REWRITTEN.rows) {
          expect(refused.ok ? '' : refused.message).toContain(row);
          expect(answer.text).toContain(row);
        }
        expect(readFileSync(file, 'utf8')).toBe(xmlOf('p2-made-stages'));

        const before = itemText(xmlOf(REWRITTEN.changed.corpus), 'Behemoth Creed');
        const now = itemText(readFileSync(pathOf(answer), 'utf8'), 'Behemoth Creed');
        for (const line of REWRITTEN.old) {
          expect([before.includes(line), now.includes(line)]).toEqual([true, false]);
        }
      });
    },
    POB_MS,
  );
});

describe('a file of his that a program holds open', () => {
  it(
    'is not replaced and stays as it was, and goes once it is closed, after a copy',
    async () => {
      await withHisFile(async (pob, file) => {
        const id = await pob.made('load', { xml: xmlOf('p2-made-two-sets') });
        const args = { build_id: id, file, owner_words: WORDS };

        const close = holdOpen(file, 'reads and writes');
        const refused = await pob.run('save', args);
        close();

        expect(refused).toMatchObject({ ok: false, code: 'save-failed' });
        expect(readFileSync(file, 'utf8')).toBe(xmlOf('p2-made-stages'));
        expect(readdirSync(dirname(file))).toEqual([basename(file)]);

        const { text, data } = await pob.answered('save', args);
        expect(text).toContain(`on the user's words: "${WORDS}"`);
        expect(readFileSync(file, 'utf8')).toBe(xmlOf('p2-made-two-sets'));
        expect(readdirSync(dirname(file))).toEqual([basename(file)]);
        expect(data).toMatchObject({ old_file: { kind: 'replaced', heldIn: [expect.anything()] } });
        const copy = /^The old file is kept as (.+)$/mu.exec(text)?.[1] ?? '';
        expect(readFileSync(copy, 'utf8')).toBe(xmlOf('p2-made-stages'));
      });
    },
    POB_MS,
  );
});
