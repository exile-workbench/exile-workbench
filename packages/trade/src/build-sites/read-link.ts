// Reading a build link (S43 R17, R18): the site and the id are taken out of it by one anchored pattern, the address to request comes from the table. No URL parser is asked: it repairs what must be refused here.
import type { Game } from '@exile-workbench/contracts';
import { allSites, hostOf, pathOf, type BuildSite, type SiteName } from './sites.ts';

export type BuildSiteLink = {
  readonly site: SiteName;
  /** Null where both games share the link's form, so it names none. */
  readonly game: Game | null;
  /** The game whose raw address this is, when the table has a second one for the link. */
  readonly askedAs: Game | null;
  readonly id: string;
  /** The raw address: always `https`, host and path from the table. */
  readonly host: string;
  readonly path: string;
};

type LinkRefusal = {
  readonly ok: false;
  readonly code: 'link-unknown' | 'needs-browser';
  /** The hosts whose links are read. */
  readonly sites: readonly string[];
};

export type LinkRead =
  | {
      readonly ok: true;
      readonly link: BuildSiteLink;
      /** Asked in their order, each only when the site has no build at the one before. */
      readonly others: readonly BuildSiteLink[];
    }
  | LinkRefusal;

/** Where a redirect leads: `path` is null when R18 does not allow it, `host` is for the refusal's words. */
export type RedirectTarget = { readonly path: string | null; readonly host: string };

type Site = ReturnType<typeof allSites>[number];

const MAX_ID_LENGTH = 100;
const ID_PART = /^[\w-]+$/u;

// Scheme, authority, path. The query and the fragment are dropped, white space in them fits nothing.
const LINK = /^([a-z\d]+):\/\/([^/?#]*)(\/[^?#]*)?(?:[?#]\S*)?$/i;
// A `Location`: its authority (absent on the same host) and its path. A scheme other than https leaves no path that fits.
const LOCATION = /^(?:(?:https:)?\/\/([^/?#]*))?(\/[^?#]*)?(?:[?#]\S*)?$/i;

const refused = (code: LinkRefusal['code']): LinkRefusal => ({
  ok: false,
  code,
  sites: [...new Set(allSites().flatMap(({ links }) => links.map(hostOf)))],
});

const isId = (id: string, parts: BuildSite['parts']): boolean => {
  const named = id.split('/');
  return (
    id.length <= MAX_ID_LENGTH && named.length <= parts && named.every((part) => ID_PART.test(part))
  );
};

type Named = Pick<BuildSiteLink, 'game' | 'askedAs'>;

const linkOf = ({ site, raw }: Site, id: string, named: Named): BuildSiteLink => ({
  site,
  ...named,
  id,
  host: hostOf(raw),
  path: pathOf(raw, id),
});

const idIn = (entry: Site, host: string, path: string): string | null =>
  entry.links
    .filter((link) => hostOf(link) === host && path.startsWith(pathOf(link, '')))
    .map((link) => path.slice(pathOf(link, '').length))
    .find((id) => isId(id, entry.parts)) ?? null;

const webLink = (host: string, path: string): LinkRead => {
  const known = allSites().filter(({ links }) => links.some((link) => hostOf(link) === host));
  if (known.length === 0) {
    return refused('link-unknown');
  }
  const read = known.flatMap((entry) => {
    const id = idIn(entry, host, path);
    return id === null ? [] : [{ entry, id }];
  });
  const game = read.length === 1 ? (read[0]?.entry.game ?? null) : null;
  // Two lists with one raw address are asked once.
  const [link, ...others] = read
    .filter(({ entry }, at) => read.findIndex((one) => one.entry.raw === entry.raw) === at)
    .map(({ entry, id }, _at, { length }) =>
      linkOf(entry, id, { game, askedAs: length > 1 ? entry.game : null }),
    );
  return link === undefined ? refused('needs-browser') : { ok: true, link, others };
};

const wordLink = (game: Game, word: string, path: string): LinkRead => {
  const entry = allSites().find((site) => site.game === game && site.word === word);
  if (entry === undefined) {
    return refused('link-unknown');
  }
  const id = path.slice(1);
  return isId(id, entry.parts)
    ? { ok: true, link: linkOf(entry, id, { game, askedAs: null }), others: [] }
    : refused('needs-browser');
};

/** The site, the id and the raw address of a link, or why nothing is sent for it. */
export const readLink = (text: string): LinkRead => {
  const [, scheme = '', authority = '', path = ''] = LINK.exec(text.trim()) ?? [];
  switch (scheme.toLowerCase()) {
    case 'http':
    case 'https':
      return webLink(authority.toLowerCase(), path);
    case 'pob':
      return wordLink('poe1', authority, path);
    case 'pob2':
      return wordLink('poe2', authority, path);
    default:
      return refused('link-unknown');
  }
};

// The text is the site's: only a plain host name of it is repeated.
const hostNamed = (location: string, base: string): string => {
  const host = URL.parse(location, `https://${base}`)?.hostname ?? '';
  return /^[\w.:[\]-]{1,253}$/u.test(host) ? host : 'an address without a readable host';
};

/** Where `location` leads from `link`: allowed is `https` on the same host, at the site's raw or link path of the same id. */
export const sameTarget = (link: BuildSiteLink, location: string): RedirectTarget => {
  const found = LOCATION.exec(location);
  const path = found?.[2] ?? '';
  const sameHost = (found?.[1] ?? link.host).toLowerCase() === link.host;
  const allowed = allSites()
    .filter(({ site }) => site === link.site)
    .flatMap(({ raw, links }) => [raw, ...links])
    .filter((address) => hostOf(address) === link.host)
    .map((address) => pathOf(address, link.id));
  return {
    path: sameHost && allowed.includes(path) ? path : null,
    host: hostNamed(location, link.host),
  };
};
