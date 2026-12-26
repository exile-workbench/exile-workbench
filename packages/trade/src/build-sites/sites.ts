// The build sites the link door reads (S43 R16): per game the links of a site and its raw address, in the words of PoB's own two lists.
import type { Game } from '@exile-workbench/contracts';

export type SiteName =
  'maxroll' | 'pobcodes' | 'pobbin' | 'poeninja' | 'pastebin' | 'rentry' | 'poedb' | 'poe2db';

/** An address is written as PoB writes it: the host, the path, `%1` for the id. A link's id stands at its end. */
export type BuildSite = {
  readonly site: SiteName;
  /** The site's word in a `pob://` or `pob2://` link: PoB's `id` in small letters. */
  readonly word: string;
  readonly links: readonly string[];
  readonly raw: string;
  /** The most parts an id has: one where PoB's pattern takes a single word. */
  readonly parts: 1 | 4;
};

// The sites whose addresses are the same in both lists, so their links name no game. `pastebinp.com` is a third party's
// copy of Pastebin: its links are read from Pastebin itself.
const SHARED = {
  pobcodes: {
    site: 'pobcodes',
    word: 'pobcodes',
    links: ['pob.codes/b/%1'],
    raw: 'api.pob.codes/%1/raw',
    parts: 1,
  },
  pobbin: {
    site: 'pobbin',
    word: 'pobbin',
    links: ['pobb.in/%1'],
    raw: 'pobb.in/pob/%1',
    parts: 4,
  },
  pastebin: {
    site: 'pastebin',
    word: 'pastebin',
    links: ['pastebin.com/%1'],
    raw: 'pastebin.com/raw/%1',
    parts: 1,
  },
  pastebinCopy: {
    site: 'pastebin',
    word: 'pastebinproxy',
    links: ['pastebinp.com/%1'],
    raw: 'pastebin.com/raw/%1',
    parts: 1,
  },
  rentry: {
    site: 'rentry',
    word: 'rentry',
    links: ['rentry.co/%1'],
    raw: 'rentry.co/paste/%1/raw',
    parts: 1,
  },
} as const satisfies Record<string, BuildSite>;

/** From `Modules/BuildSiteTools.lua` of `vendor/pob1` (lines 19-42) and `vendor/pob2` (lines 19-45). */
export const BUILD_SITES: Readonly<Record<Game, readonly BuildSite[]>> = {
  poe1: [
    {
      site: 'maxroll',
      word: 'maxroll',
      links: ['maxroll.gg/poe/pob/%1'],
      raw: 'maxroll.gg/poe/api/pob/%1',
      parts: 4,
    },
    SHARED.pobcodes,
    SHARED.pobbin,
    {
      site: 'poeninja',
      word: 'poeninja',
      links: ['poe.ninja/poe1/pob/%1', 'poe.ninja/pob/%1'],
      raw: 'poe.ninja/poe1/pob/raw/%1',
      parts: 1,
    },
    SHARED.pastebin,
    SHARED.pastebinCopy,
    SHARED.rentry,
    {
      site: 'poedb',
      word: 'poedb',
      links: ['poedb.tw/pob/%1'],
      raw: 'poedb.tw/pob/%1/raw',
      parts: 4,
    },
  ],
  poe2: [
    {
      site: 'maxroll',
      word: 'maxroll',
      links: ['maxroll.gg/poe2/pob/%1'],
      raw: 'maxroll.gg/poe2/api/pob/%1',
      parts: 4,
    },
    SHARED.pobcodes,
    SHARED.pobbin,
    {
      site: 'poeninja',
      word: 'poeninja',
      links: [
        'poe.ninja/poe2/pob/%1',
        'poe.ninja/pob/%1',
        'poe2.ninja/poe2/pob/%1',
        'poe2.ninja/pob/%1',
      ],
      raw: 'poe.ninja/poe2/pob/raw/%1',
      parts: 4,
    },
    {
      site: 'poe2db',
      word: 'poe2db',
      links: ['poe2db.tw/pob/%1'],
      raw: 'poe2db.tw/pob/%1/raw',
      parts: 4,
    },
    SHARED.pastebin,
    SHARED.pastebinCopy,
    SHARED.rentry,
  ],
} as const;

/** The host of an address of the table. */
export const hostOf = (address: string): string => address.slice(0, address.indexOf('/'));

/** The path of an address of the table with `id` in its place. */
export const pathOf = (address: string, id: string): string =>
  address.slice(address.indexOf('/')).replace('%1', () => id);

/** Both lists in one, PoE2's sites first: the user plays it, so its address is asked first. */
export const allSites = (): readonly (BuildSite & { readonly game: Game })[] =>
  (['poe2', 'poe1'] as const).flatMap((game) =>
    BUILD_SITES[game].map((entry) => ({ ...entry, game })),
  );

/** Whether a request of the link door may go to this host at all. */
export const isRawHost = (host: string): boolean =>
  allSites().some(({ raw }) => hostOf(raw) === host);
