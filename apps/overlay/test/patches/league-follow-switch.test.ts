// @layer budget (two patched vendor trees and two esbuild bundles of their Leagues: over the module cap by the tree copies).
// S16 R43, A7. Behaviour: the patched Leagues.ts of both overlays (APT, EE2) is bundled and its load() run against
// followLeague's output: a renderer holding the old league selects the daemon's at that read, and a league GGG does not
// list yet changes nothing. Text only: the 60000 ms re-read timer and the ew-league-switched listener are matched in the
// patched OverlayWindow.vue (the timer is not run). Main's followed() (proxy-routes.ts:150-164) is covered by
// src/main/proxy-routes-poe1.test.ts: the PoE1 list read asks /status (:108), the PoE2 list answers the daemon's league
// (the S16 R43, AC46 case). Limit: APT drops the permanent Hardcore, every NoParties league and a non-event HardMode one
// from its list (a challenge Hardcore league is followed); a daemon league it drops leaves the list empty, load() throws
// and catches: the old league stays and an error shows.
// S6 R52: the setup of the patched SettingsWindow.vue over the real Config.ts, its template not drawn: Save keeps a league that arrived while it was open.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { followLeague, type FollowGame } from '../../src/main/league-follow.ts';
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';

// The host Leagues and Config talk to: the proxy answers the list the test sets on globalThis, the stored config is one
// of the newest version either overlay has, so neither upgrades it.
const IPC_STUB = [
  'const g = globalThis as unknown as { ewFollowLeagues?: string }',
  'export const Host = {',
  "  proxy: async () => new Response(g.ewFollowLeagues ?? '[]', { status: 200 }),",
  '  getConfig: async () => JSON.stringify({',
  "    configVersion: 99, language: 'en', realm: 'pc-ggg', fontSize: 16, commands: [], alphas: [],",
  "    widgets: ['price-check', 'item-check', 'delve-grid', 'library'].map((wmType, i) => ({ wmId: i + 1, wmType }))",
  '  }),',
  '  sendEvent: () => undefined,',
  '  onEvent: () => undefined',
  '}',
  'export const MainProcess = Host',
  '',
].join('\n');

const I18N_STUB = 'export const useI18n = () => ({ t: (key: string) => key })\n';

// The overlay's own data module with the donor lists it reads from files at its start left empty (APT's shape, EE2's).
const DATA_STUB = [
  "export * from './assets/data'",
  'export const APP_PATRONS = Object.assign([], { sources: [] })',
  '',
].join('\n');

// SettingsWindow's own setup, run as the overlay runs it but drawn nowhere: `wm.hide` is the window manager's.
const ENTRY = [
  "import { createApp, nextTick, reactive } from 'vue'",
  "import { AppConfig, initConfig } from '@/web/Config'",
  "import { useLeagues } from '@/web/background/Leagues'",
  "import SettingsWindow from './web/settings/ew-settings-window'",
  'export { AppConfig, initConfig, nextTick, useLeagues }',
  'export const openSettings = async () => {',
  "  const config = reactive({ wmId: 9, wmWants: 'hide', wmFlags: [] as string[] })",
  '  const app = createApp({})',
  "  app.provide('wm', { hide: () => { config.wmWants = 'hide' } })",
  '  const page = app.runWithContext(() => SettingsWindow.setup({ config }))',
  '  await nextTick()',
  "  config.wmWants = 'show'",
  '  await nextTick()',
  '  return { save: page.save, close: page.cancel, pick: (id: string) => { page.configClone.value.leagueId = id } }',
  '}',
  '',
].join('\n');

const OVERLAY_WINDOW = 'renderer/src/web/overlay/OverlayWindow.vue';
const ConfigSchema = z.looseObject({ leagueId: z.string().optional() });
const LeaguesSchema = z.looseObject({ load: z.function() });
const SettingsSchema = z.object({
  save: z.custom<() => void>((value) => typeof value === 'function'),
  close: z.custom<() => void>((value) => typeof value === 'function'),
  pick: z.custom<(league: string) => void>((value) => typeof value === 'function'),
});
const NEW_LEAGUE = 'Night League';

const called = (mod: BundledModule, name: string): unknown => {
  const value = mod[name];
  if (typeof value !== 'function') {
    throw new Error(`the bundle exports no function ${name}`);
  }
  const out: unknown = Reflect.apply(value, undefined, []);
  return out;
};

/** One patched renderer: its OverlayWindow.vue text, its league, and one league-list read answered as main answers it. */
const rendererOf = (vendor: 'apt' | 'ee2', game: FollowGame) => {
  let tree = '';
  let mod: BundledModule = {};
  const config = () => ConfigSchema.parse(called(mod, 'AppConfig'));
  return {
    setUp: async () => {
      tree = await applyPatches(vendor);
      const src = join(tree, 'renderer', 'src');
      const ipc = join(src, 'ew-ipc-stub.ts');
      writeFileSync(ipc, IPC_STUB);
      const i18n = join(src, 'ew-i18n-stub.ts');
      writeFileSync(i18n, I18N_STUB);
      const data = join(src, 'ew-data-stub.ts');
      writeFileSync(data, DATA_STUB);
      const settings = join(src, 'web', 'settings');
      const [, script = ''] =
        /<script lang="ts">\n([\s\S]*?)<\/script>/u.exec(
          readFileSync(join(settings, 'SettingsWindow.vue'), 'utf8'),
        ) ?? [];
      writeFileSync(join(settings, 'ew-settings-window.ts'), script);
      writeFileSync(join(src, 'ew-follow-entry.ts'), ENTRY);
      mod = await bundleFrom(tree, 'renderer/src/ew-follow-entry.ts', {
        '@/web/background/IPC': ipc,
        './IPC': ipc,
        'vue-i18n': i18n,
        '@/assets/data': data,
      });
      await called(mod, 'initConfig');
    },
    tearDown: () => {
      Reflect.set(globalThis, 'ewFollowLeagues', undefined);
      if (tree !== '') {
        rmSync(tree, { recursive: true, force: true });
      }
    },
    overlayWindow: () => readFileSync(join(tree, OVERLAY_WINDOW), 'utf8'),
    select: (league: string | undefined) => {
      // On the live config itself: the schema's answer is a copy.
      Reflect.set(z.custom<object>().parse(called(mod, 'AppConfig')), 'leagueId', league);
    },
    league: () => config().leagueId,
    /** Vue's pending watchers, run: rejects with what one of them throws. */
    settled: async () => {
      await called(mod, 'nextTick');
    },
    openSettings: async () => SettingsSchema.parse(await called(mod, 'openSettings')),
    /** GGG's list `site` passed through main's filter for `daemonLeague`, read once; the league the renderer then holds. */
    readList: async (site: string, daemonLeague: string) => {
      Reflect.set(globalThis, 'ewFollowLeagues', followLeague(site, game, daemonLeague));
      const leagues = LeaguesSchema.parse(called(mod, 'useLeagues'));
      await Reflect.apply(leagues.load, undefined, []);
      return config().leagueId;
    },
  };
};

// GGG's PoE1 list in the shape and order of `packages/contracts/fixtures/trade/poe1-leagues.json`.
const poe1League = (id: string, rules: readonly string[] = []) => ({
  id,
  rules: rules.map((rule) => ({ id: rule })),
});
const POE1_SITE = [
  poe1League('Mercenaries'),
  poe1League('Hardcore Mercenaries', ['Hardcore']),
  poe1League('SSF Mercenaries', ['NoParties']),
  poe1League('Standard'),
  poe1League('Hardcore', ['Hardcore']),
  { ...poe1League('Mercenaries Event'), event: true },
] as const;

/** GGG's list per game, and the same list with a new league listed first (release night). */
const sitesOf = (game: FollowGame): { site: string; released: string } => {
  if (game === 'poe1') {
    return {
      site: JSON.stringify(POE1_SITE),
      released: JSON.stringify([poe1League(NEW_LEAGUE), ...POE1_SITE]),
    };
  }
  // The site's PoE2 list as read for the launcher's first-league fixture.
  const site = readFixture('apps/overlay/src/main/launcher/fixtures/leagues-r1.json');
  const entry = JSON.stringify({ id: NEW_LEAGUE, realm: 'poe2', text: NEW_LEAGUE });
  return { site, released: site.replace('{"result":[', `{"result":[${entry},`) };
};

describe.each([
  { vendor: 'apt', game: 'poe1', leagues: ['Mercenaries', 'Standard'] },
  { vendor: 'ee2', game: 'poe2', leagues: ['Forbidden Rites', 'Runes of Aldur'] },
] as const)('$vendor follows the daemon league', ({ vendor, game, leagues: [held, other] }) => {
  const renderer = rendererOf(vendor, game);

  beforeAll(renderer.setUp, loadScaledMs(180_000));
  afterAll(renderer.tearDown);

  it('the patched overlay window reads the league list every 60000 ms and on ew-league-switched', () => {
    const text = renderer.overlayWindow();

    expect(text).toMatch(/window\.setInterval\(\(\) => useLeagues\(\)\.load\(\), 60_000\)/u);
    expect(text).toMatch(
      /window\.addEventListener\(["']ew-league-switched["'], \(\) => useLeagues\(\)\.load\(\)\)/u,
    );
  });

  it('a running renderer moves to the daemon league at its next read; a league GGG does not list yet changes nothing', async () => {
    const { site, released } = sitesOf(game);
    renderer.select(held);

    expect(await renderer.readList(site, other)).toBe(other);
    expect(await renderer.readList(site, held)).toBe(held);
    expect(await renderer.readList(released, NEW_LEAGUE)).toBe(NEW_LEAGUE);

    renderer.select(held);
    expect(await renderer.readList(site, NEW_LEAGUE)).toBe(held);
  });

  it('a save in Settings keeps the first league, arrived while the window was open', async () => {
    const { site } = sitesOf(game);
    renderer.select(undefined);
    const settings = await renderer.openSettings();
    await renderer.readList(site, held);
    settings.save();

    expect(renderer.league()).toBe(held);
  });

  it('a save in Settings keeps the league switched to while the window was open', async () => {
    const { site } = sitesOf(game);
    renderer.select(held);
    const settings = await renderer.openSettings();
    await renderer.readList(site, other);
    settings.save();

    expect(renderer.league()).toBe(other);
  });

  it('the first league arrives with Settings closed and no watcher fails', async () => {
    renderer.select(undefined);
    const settings = await renderer.openSettings();
    settings.close();
    await renderer.settled();
    renderer.select(held);

    await expect(renderer.settled()).resolves.toBeUndefined();
  });
  it('a league picked in Settings is the one saved, a switch while the window is open or not', async () => {
    const { site } = sitesOf(game);
    renderer.select(held);
    const settings = await renderer.openSettings();
    settings.pick('Picked (PL1)');
    await renderer.readList(site, other);
    settings.save();

    expect(renderer.league()).toBe('Picked (PL1)');
  });
});
