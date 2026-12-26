// @layer unit. S43 R16, AC13: the site table against PoB's own two lists, read as text from vendor/.
import { bundleReader } from '@exile-workbench/config/testing';
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { BUILD_SITES, isRawHost, type BuildSite } from './sites.ts';

const LUA_FILES = {
  poe1: 'vendor/pob1/src/Modules/BuildSiteTools.lua',
  poe2: 'vendor/pob2/src/Modules/BuildSiteTools.lua',
} as const satisfies Record<Game, string>;

const luaOf = (game: Game): string =>
  new TextDecoder().decode(bundleReader(new URL('../../../../', import.meta.url))(LUA_FILES[game]));

/**
 * PoB's `regexURL` per word as it was when the table was made: a host or a form PoB adds shows here, and the table is
 * looked at again. Each link of the table is run through it too.
 */
const LINK_PATTERNS: Readonly<Record<Game, Readonly<Record<string, string>>>> = {
  poe1: {
    maxroll: 'maxroll%.gg/poe/pob/(.+)%s*$',
    pobcodes: 'pob%.codes/b/([^?%s]+)[^%s]*%s*$',
    pobbin: 'pobb%.in/(.+)%s*$',
    poeninja: 'poe%.ninja/?p?o?e?1?/pob/(%w+)%s*$',
    pastebin: 'pastebin%.com/(%w+)%s*$',
    pastebinproxy: 'pastebinp%.com/(%w+)%s*$',
    rentry: 'rentry%.co/(%w+)%s*$',
    poedb: 'poedb%.tw/pob/(.+)%s*$',
  },
  poe2: {
    maxroll: 'maxroll%.gg/poe2/pob/(.+)%s*$',
    pobcodes: 'pob%.codes/b/([%w_-]+)%f[/?#%s%z].*$',
    pobbin: 'pobb%.in/(.+)%s*$',
    poeninja: 'poe2?%.ninja/?p?o?e?2?/pob/(.+)%s*$',
    poe2db: 'poe2db%.tw/pob/(.+)%s*$',
    pastebin: 'pastebin%.com/(%w+)%s*$',
    pastebinproxy: 'pastebinp%.com/(%w+)%s*$',
    rentry: 'rentry%.co/(%w+)%s*$',
  },
} as const;

type Fields = ReadonlyMap<string, string>;

const pobSites = (lua: string): readonly Fields[] => {
  const list = lua.split('buildSites.websiteList = {')[1]?.split('\n}')[0] ?? '';
  return list
    .split('label = "')
    .slice(1)
    .map(
      (entry) =>
        new Map(
          [...entry.matchAll(/\b([a-z]{2,12}) ?= ?"([^"]*)"/giu)].map(
            ([, key = '', value = '']) => [key, value] as const,
          ),
        ),
    );
};

/** A Lua pattern of the lists as a JS one: `%f[set]` is the place before one of the set or the end. */
const jsPattern = (lua: string): RegExp =>
  new RegExp(
    lua
      .replaceAll(/%f\[([^\]]*)\]/gu, '(?=[$1]|$)')
      .replaceAll('%z', '')
      .replaceAll(/%([.ws])/gu, String.raw`\$1`),
  );

const ID = 'Abc123';

const entryDifferences = (
  { word, raw, links }: BuildSite,
  fields: Fields,
  pinned: string | undefined,
): readonly string[] => {
  const plain = (key: string): string => (fields.get(key) ?? '').replaceAll('%.', '.');
  const pattern = fields.get('regexURL') ?? '';
  const isCopy = word === 'pastebinproxy';
  // The one raw address that is not PoB's: a link of the copy is read from Pastebin.
  const wanted = isCopy ? 'pastebinp.com/raw/%1' : raw;
  return [
    ...(plain('downloadURL') === wanted ? [] : [`${word}: raw ${plain('downloadURL')}`]),
    ...(isCopy || links.includes(plain('linkURL')) ? [] : [`${word}: link ${plain('linkURL')}`]),
    ...(pattern === pinned ? [] : [`${word}: links ${pattern}`]),
    ...links
      .map((link) => link.replace('%1', ID))
      .filter((link) => jsPattern(pattern).exec(link)?.[1] !== ID)
      .map((link) => `${word}: PoB does not read ${link}`),
  ];
};

/** What the table and one of PoB's lists say differently, one line each. */
const differences = (game: Game, lua: string): readonly string[] => {
  const pob = new Map(
    pobSites(lua).map((fields) => [fields.get('id')?.toLowerCase() ?? 'no id', fields] as const),
  );
  const words = BUILD_SITES[game].map(({ word }) => word);
  return [
    ...[...pob.keys()].filter((word) => !words.includes(word)).map((word) => `${word}: new`),
    ...BUILD_SITES[game].flatMap((entry) => {
      const fields = pob.get(entry.word);
      return fields === undefined
        ? [`${entry.word}: gone`]
        : entryDifferences(entry, fields, LINK_PATTERNS[game][entry.word]);
    }),
  ];
};

describe('the site table', () => {
  it('holds every site, host and raw address of both vendored lists', () => {
    expect(pobSites(luaOf('poe1'))).toHaveLength(8);
    expect(pobSites(luaOf('poe2'))).toHaveLength(8);
    expect(differences('poe1', luaOf('poe1'))).toEqual([]);
    expect(differences('poe2', luaOf('poe2'))).toEqual([]);
  });

  it.each([
    {
      what: 'a moved raw address',
      from: '"pobb.in/pob/%1"',
      to: '"pobb.in/raw/%1"',
      line: 'pobbin: raw pobb.in/raw/%1',
    },
    {
      what: 'a new link host',
      from: 'regexURL = "rentry%.co/',
      to: 'regexURL = "rentry%.org/',
      line: 'rentry: PoB does not read rentry.co/Abc123',
    },
    { what: 'a new site', from: 'id = "PoE2DB"', to: 'id = "NewSite"', line: 'newsite: new' },
  ])('$what in a vendored list is named', ({ from, to, line }) => {
    expect(differences('poe2', luaOf('poe2').replace(from, to))).toContain(line);
  });

  it('knows the hosts a request may go to and no other', () => {
    const hosts = ['pobb.in', 'api.pob.codes', 'pastebin.com', 'poe2db.tw'];
    const others = ['pastebinp.com', 'pob.codes', 'poe2.ninja', 'POBB.IN', 'evil.example', ''];
    expect(hosts.filter((host) => isRawHost(host))).toEqual(hosts);
    expect(others.filter((host) => isRawHost(host))).toEqual([]);
  });
});
