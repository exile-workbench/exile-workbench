// @layer budget (one patched APT tree and one esbuild bundle of its Config and Leagues: over the module cap by the bundle).
// S24 R9, AC6: the patched APT renderer loads a stored language other than en as en with realm pc-ggg, and a fresh
// profile selects the first challenge league GGG lists, wherever Standard stands in the list.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';

const PATCH = '0011-english-first-league.patch';

// The host APT's Config and Leagues talk to: the stored config and the league list come from globals the test sets.
const IPC_STUB = [
  'const g = globalThis as unknown as { ewStored?: string, ewLeagues?: string }',
  'export const Host = {',
  '  getConfig: async () => g.ewStored ?? null,',
  "  proxy: async () => new Response(g.ewLeagues ?? '[]', { status: 200 }),",
  '  sendEvent: () => undefined,',
  '  onEvent: () => undefined',
  '}',
  '',
].join('\n');

const ENTRY = [
  "export { initConfig, AppConfig } from '@/web/Config'",
  "export { useLeagues } from '@/web/background/Leagues'",
  '',
].join('\n');

const FixtureSchema = z.object({ body: z.string() });
const LeaguesSchema = z.array(z.looseObject({ id: z.string() }));
const StateSchema = z.looseObject({
  language: z.string(),
  realm: z.string(),
  useIntlSite: z.boolean(),
  leagueId: z.string().optional(),
});

/** The stub's two answers live on globalThis (IPC_STUB reads them). */
const setGlobal = (name: 'ewStored' | 'ewLeagues', value: string | undefined): void => {
  Reflect.set(globalThis, name, value);
};

const call = async (mod: BundledModule, name: string, ...args: unknown[]): Promise<unknown> => {
  const value = mod[name];
  if (typeof value !== 'function') {
    throw new Error(`the bundle exports no function ${name}`);
  }
  const out: unknown = await Reflect.apply(value, undefined, args);
  return out;
};

const parsedJson = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
};

/** The recorded PoE1 league list (challenge league first), and the same list with Standard moved to the front. */
const leagueLists = (): { challengeFirst: string; standardFirst: string } => {
  const fixture = FixtureSchema.parse(
    parsedJson(readFixture('packages/contracts/fixtures/trade/poe1-leagues.json')),
  );
  const list = LeaguesSchema.parse(parsedJson(fixture.body));
  const standard = list.filter((league) => league.id === 'Standard');
  return {
    challengeFirst: fixture.body,
    standardFirst: JSON.stringify([...standard, ...list.filter((l) => l.id !== 'Standard')]),
  };
};

describe('english and first league', () => {
  let tree = '';
  let mod: BundledModule = {};

  beforeAll(async () => {
    tree = await applyPatches('apt', [PATCH]);
    writeFileSync(join(tree, 'renderer/src/ew-ipc-stub.ts'), IPC_STUB);
    writeFileSync(join(tree, 'renderer/src/ew-english-entry.ts'), ENTRY);
    const stub = join(tree, 'renderer/src/ew-ipc-stub.ts');
    mod = await bundleFrom(tree, 'renderer/src/ew-english-entry.ts', {
      '@/web/background/IPC': stub,
      './IPC': stub,
    });
  }, loadScaledMs(180_000));

  afterAll(() => {
    setGlobal('ewStored', undefined);
    setGlobal('ewLeagues', undefined);
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('a stored language ru loads en with realm pc-ggg, and a fresh league list selects its challenge league', async () => {
    // A stored config at the current configVersion (18): APT's own upgrades leave it as it is.
    setGlobal(
      'ewStored',
      JSON.stringify({
        configVersion: 18,
        language: 'ru',
        realm: 'pc-garena',
        useIntlSite: true,
        fontSize: 16,
        widgets: [{ wmType: 'price-check', merchantOnly: true }],
      }),
    );
    const lists = leagueLists();

    await call(mod, 'initConfig');
    const loaded = StateSchema.parse(await call(mod, 'AppConfig'));

    expect({ language: loaded.language, realm: loaded.realm, intl: loaded.useIntlSite }).toEqual({
      language: 'en',
      realm: 'pc-ggg',
      intl: false,
    });
    expect(loaded.leagueId).toBeUndefined();

    for (const list of [lists.challengeFirst, lists.standardFirst]) {
      setGlobal('ewLeagues', list);
      const leagues = z
        .object({ load: z.function() })
        .loose()
        .parse(await call(mod, 'useLeagues'));
      const config = z.looseObject({}).parse(await call(mod, 'AppConfig'));
      delete config['leagueId'];

      await Reflect.apply(leagues.load, undefined, []);

      expect(StateSchema.parse(await call(mod, 'AppConfig')).leagueId).toBe('Mercenaries');
    }
  });
});
