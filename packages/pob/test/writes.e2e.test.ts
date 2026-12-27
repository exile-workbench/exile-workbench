// @layer e2e. Every command on a real PoB, and what stands on the disk around the module's own folder after it.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { POB_COMMANDS } from '../src/index.ts';
import { seenListing, stored } from '../src/market/listings/listings.testkit.ts';
import { encodeExportCode } from '../src/save/export.ts';
import { xmlOf } from './corpus.testkit.ts';
import { sharedPobs, withFolder, type Opened, ofCharacter } from './pob.testkit.ts';

const POB_MS = loadScaledMs(120_000);
const { withPobIn } = sharedPobs();

const CORPUS = 'p2-made-two-sets';
const BOSS = [{ kind: 'config', option: 'enemyIsBoss', value: 'Uber' }] as const;
const WORDS = 'yes, put it into my file';

/** Every file under `root` but those of the module, with its bytes and the time of its last write. */
const around = (root: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => join(parentPath, name))
      .filter((path) => !path.startsWith(join(root, 'data', 'pob')))
      .map((path) => [path, `${String(statSync(path).mtimeMs)} ${readFileSync(path, 'utf8')}`]),
  );

describe('every command but save', () => {
  it(
    "writes nothing outside the module's folder, save its one target",
    async () => {
      await withFolder(async (root) => {
        const his = join(root, 'Builds', 'his.xml');
        mkdirSync(join(root, 'Builds'));
        mkdirSync(join(root, 'data'));
        const old = ofCharacter(xmlOf(CORPUS));
        writeFileSync(his, old);
        writeFileSync(join(root, 'Builds', 'other.xml'), 'another file of his');
        const before = around(root);

        const commands = async (pob: Opened): Promise<void> => {
          const ran = new Set<string>();
          const run = async (command: string, args: object): Promise<unknown> => {
            ran.add(command);
            const { data } = await pob.answered(command, args);
            expect(around(root), command).toEqual(before);
            return data;
          };
          const made = async (command: string, args: object): Promise<string> =>
            z.object({ build_id: z.string() }).parse(await run(command, args)).build_id;

          pob.market.market.itemFilters.standing(() => ({ ok: true, stats: [], unmapped: [] }));
          const id = await made('load', { file: his });
          await made('load', { code: encodeExportCode(xmlOf(CORPUS)) });
          const other = await made('change', { build_id: id, changes: BOSS });
          const one = { build_id: id } as const;
          await run('builds', {});
          await run('stats', one);
          await run('why', { ...one, output: 'Life', measure_top: 1 });
          await run('show', { ...one, part: 'items' });
          await run('check-config', { ...one, only: ['enemyIsBoss'] });
          await run('try', { ...one, changes: BOSS });
          const late = await run('rank', { ...one, candidates: [{ changes: BOSS }], wait_s: 0 });
          await run('run', z.object({ run_id: z.string() }).parse(late));
          await run('plan', { ...one, points: 1, wait_s: 50 });
          await run('upgrades', { ...one, slot: 'Ring 1' });
          const life = { type: 'and', filters: [{ id: 'explicit.stat_3299347043' }] };
          await run('search', { ...one, slot: 'Ring 1', query: { stats: [life] } });
          await run('outfit', { ...one, slots: ['Ring 1'], budget: 1 });
          await run('price', { ...one, slot: 'Ring 1' });
          const found = await stored(pob.market.deps.listings, seenListing());
          await run('listing', { item_id: found });
          await run('compare', { ...one, other_build_id: other });
          await run('defence', one);
          await run('carry', { ...one, from_build_id: other });
          await run('guide', { ...one, guide_build_id: other });
          await run('state', { ...one, state_build_id: other });
          await run('characters', { game: 'poe2' });
          // Its code is too long for an answer, so `export` writes a file too.
          const long = await made('load', { xml: xmlOf('p1-perforate') });
          await run('export', { build_id: long });
          expect(readdirSync(join(root, 'data', 'pob', 'exports'))).toEqual([`${long}.txt`]);
          const all = POB_COMMANDS.map(({ name }) => name);
          expect(new Set([...ran, 'save'])).toEqual(new Set(all));

          await pob.answered('save', { build_id: other, file: his, owner_words: WORDS });
        };
        await withPobIn(join(root, 'data'), commands, {
          buildsFolders: { poe1: null, poe2: join(root, 'Builds') },
        });

        const { [his]: text = '', ...rest } = around(root);
        const { [his]: was, ...others } = before;
        expect(rest).toEqual(others);
        expect(text).not.toBe(was);
        expect(text).toContain('Uber');
        // His old file stands whole among the copies.
        const copies = join(root, 'data', 'pob', 'copies');
        expect(readdirSync(copies).map((name) => readFileSync(join(copies, name), 'utf8'))).toEqual(
          [old],
        );
      });
    },
    2 * POB_MS,
  );
});
