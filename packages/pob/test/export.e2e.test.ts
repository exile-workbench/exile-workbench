// @layer e2e. S43 AC39, AC75, R32: the code `export` gives, read by the import box of a real PoB.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import type { Outputs } from '../src/engine/protocol.ts';
import { describe, expect, it } from 'vitest';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  withEngine,
  fileOf,
} from './corpus.testkit.ts';
import { withFolder, withPobIn } from './pob.testkit.ts';
import { CHANGED, codeOf, corpusOf, madeChanged, REWRITTEN, VENDOR } from './saved.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const IMPORT_BOX = [join(import.meta.dirname, 'import-code.lua')] as const;

type Exported = { readonly name: string; readonly code: string; readonly want: Outputs };

describe('an exported code', () => {
  it.each(['poe1', 'poe2'] as const)(
    "loads to the same outputs through PoB's own import: %s",
    async (game) => {
      const exported = await withFolder(async (dir) =>
        withPobIn(dir, async (pob) => {
          const codes: Exported[] = [];
          for (const name of corpusOf(game)) {
            const id = await pob.made('load', { xml: fileOf(name) });
            const answer = await pob.answered('export', { build_id: id });
            codes.push({ name, code: codeOf(answer), want: expectedOutputs(name) });
          }
          for (const wanted of CHANGED[game]) {
            const { corpus, after } = wanted;
            const id = await madeChanged(pob, wanted);
            const answer = await pob.answered('export', { build_id: id });
            const want = expectedOutputs(corpus, after);
            codes.push({ name: `${corpus}, ${after}`, code: codeOf(answer), want });
          }
          return codes;
        }),
      );
      expect(exported).toHaveLength({ poe1: 10, poe2: 5 }[game]);

      const wrong = await withEngine(
        VENDOR[game],
        async (ask) => {
          const found: string[] = [];
          for (const { name, code, want } of exported) {
            const { outputs } = measuredOf(await ask({ op: 'measure', xml: code, changes: [] }));
            found.push(...outputDifferences(want, outputs).map((line) => `${name}: ${line}`));
          }
          return found;
        },
        IMPORT_BOX,
      );
      expect(wrong).toEqual([]);
    },
    2 * POB_MS,
  );
});

describe('a line PoB rewrote', () => {
  it(
    'is named in the answer of export',
    async () => {
      await withFolder(async (dir) => {
        await withPobIn(dir, async (pob) => {
          const id = await madeChanged(pob, REWRITTEN.changed);
          const answer = await pob.answered('export', { build_id: id });
          for (const row of REWRITTEN.rows) {
            expect(answer.text).toContain(row);
          }
          expect(await pob.made('load', { code: codeOf(answer) })).toBe(id);
        });
      });
    },
    POB_MS,
  );
});
