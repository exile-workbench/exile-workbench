// @layer unit. S43 R16, R17, R18, AC14, AC69: which links are read, to which raw address, and which are refused with nothing to send.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readLink, sameTarget, type BuildSiteLink } from './read-link.ts';
import { allSites, isRawHost } from './sites.ts';

const addressOf = (text: string): string => {
  const read = readLink(text);
  return read.ok ? `${String(read.link.game)} ${read.link.host}${read.link.path}` : read.code;
};

const HTTP = 'http:';

// Each names another host, or a host of the table in a form R17 does not take.
const OTHER_HOSTS: readonly string[] = [
  'https://pobb.in.evil.example/abc',
  'https://evil-pobb.in/abc',
  'https://evil.example/pobb.in/abc',
  'https://evil.example/?https://pobb.in/abc',
  'https://pobb.in./abc',
  'https://www.pobb.in/abc',
  'https://xn--pbb-sdc.in/abc',
  'https://p\u{43E}bb.in/abc',
  'https://\u{FF50}obb.in/abc',
  'https://pobb\u{3002}in/abc',
  'https://po\u{AD}bb.in/abc',
  'https://user@pobb.in/abc',
  'https://user:word@pobb.in/abc',
  'https://@pobb.in/abc',
  'https://pobb.in@evil.example/abc',
  String.raw`https://evil.example\@pobb.in/abc`,
  String.raw`https://pobb.in\@evil.example/abc`,
  String.raw`https://pobb.in\.evil.example/abc`,
  String.raw`https:\\pobb.in\abc`,
  'https://pobb.in%2fabc',
  'https://pobb.in%2eevil.example/abc',
  'https://pobb%2ein/abc',
  'https://po\tbb.in/abc',
  'https://pobb.in\n.evil.example/abc',
  'https://pobb.in\0.evil.example/abc',
  'https://pobb.in:443/abc',
  'https://pobb.in:8443/abc',
  'https://pobb.in:/abc',
  'https://127.0.0.1/abc',
  'https://127.1/abc',
  'https://2130706433/abc',
  'https://0x7f000001/abc',
  'https://0177.0.0.1/abc',
  'https://169.254.169.254/latest/meta-data',
  'https://[::1]/abc',
  'https://[::ffff:127.0.0.1]/abc',
  'https://localhost:17860/v1/status',
  'https:///pobb.in/abc',
  'https:/pobb.in/abc',
  'https:pobb.in/abc',
  'wss://pobb.in/abc',
  'file://pobb.in/abc',
  'view-source:https://pobb.in/abc',
  'https://pobb.in/abc?x=\ty',
] as const;

const NO_LINKS: readonly string[] = ['', '//pobb.in/abc', 'pobb.in/abc', 'abc'] as const;

const OTHER_PATHS: readonly string[] = [
  'https://pobb.in',
  'https://pobb.in/',
  'https://pobb.in//abc',
  'https://pobb.in/abc/',
  'https://pobb.in/abc//def',
  'https://pobb.in/..',
  'https://pobb.in/../abc',
  'https://pobb.in/abc/../def',
  'https://pobb.in/./abc',
  'https://pobb.in/abc.def',
  'https://pobb.in/%2e%2e/abc',
  'https://pobb.in/abc%2fdef',
  'https://pobb.in/abc%5cdef',
  'https://pobb.in/abc%00',
  String.raw`https://pobb.in/abc\..\def`,
  'https://pobb.in/ab\tc',
  'https://pobb.in/ab\ncd',
  'https://pobb.in/abc https://evil.example/',
  'https://pobb.in/abc;x=1',
  'https://pobb.in/abc@evil.example',
  'https://pobb.in/abc:8443',
  'https://pobb.in/%1',
  'https://pobb.in/\u{430}bc',
  'https://pobb.in/a/b/c/d/e',
  `https://pobb.in/${'a'.repeat(101)}`,
  'https://maxroll.gg/poe2/build-guides/some-guide',
  'https://maxroll.gg/poe2/pob/../../admin',
  'https://poe.ninja/poe2/builds/some-league',
  'https://pob.codes/b/abc/def',
  'https://pastebin.com/u/someone',
  'https://poedb.tw/us/Fireball',
] as const;

describe('a link', () => {
  it('with another host, a port, a user part, another path or a dot part is refused', () => {
    const hosts = [...OTHER_HOSTS, ...NO_LINKS];
    expect(hosts.filter((text) => addressOf(text) !== 'link-unknown')).toEqual([]);
    expect(OTHER_PATHS.filter((text) => addressOf(text) !== 'needs-browser')).toEqual([]);
  });

  it('that is refused lists the hosts that are read', () => {
    const read = readLink('https://evil.example/abc');
    expect(read.ok ? [] : read.sites).toEqual([
      'maxroll.gg',
      'pob.codes',
      'pobb.in',
      'poe.ninja',
      'poe2.ninja',
      'poe2db.tw',
      'pastebin.com',
      'pastebinp.com',
      'rentry.co',
      'poedb.tw',
    ]);
  });

  it.each([
    ['https://maxroll.gg/poe/pob/ab12', 'poe1 maxroll.gg/poe/api/pob/ab12'],
    ['https://maxroll.gg/poe2/pob/ab12', 'poe2 maxroll.gg/poe2/api/pob/ab12'],
    ['https://pob.codes/b/ab_1-2', 'null api.pob.codes/ab_1-2/raw'],
    ['https://pobb.in/Ab-1_2', 'null pobb.in/pob/Ab-1_2'],
    ['https://pobb.in/u/someone/slug', 'null pobb.in/pob/u/someone/slug'],
    ['https://poe.ninja/poe1/pob/ab12', 'poe1 poe.ninja/poe1/pob/raw/ab12'],
    ['https://poe.ninja/poe2/pob/ab12', 'poe2 poe.ninja/poe2/pob/raw/ab12'],
    ['https://poe2.ninja/pob/ab12', 'poe2 poe.ninja/poe2/pob/raw/ab12'],
    ['https://poe.ninja/pob/ab12', 'null poe.ninja/poe2/pob/raw/ab12'],
    ['https://pastebin.com/ab12', 'null pastebin.com/raw/ab12'],
    ['https://pastebinp.com/ab12', 'null pastebin.com/raw/ab12'],
    ['https://rentry.co/ab12', 'null rentry.co/paste/ab12/raw'],
    ['https://poedb.tw/pob/ab12', 'poe1 poedb.tw/pob/ab12/raw'],
    ['https://poe2db.tw/pob/ab12', 'poe2 poe2db.tw/pob/ab12/raw'],
    [`https://pobb.in/${'a'.repeat(100)}`, `null pobb.in/pob/${'a'.repeat(100)}`],
    // The spec's edges: white space around, capitals in the host, http, a query, a fragment.
    ['\r\n  HTTPS://pobb.in/ab12 \n', 'null pobb.in/pob/ab12'],
    [`${HTTP}//PoBb.In/ab12?utm=1&to=https://evil.example#x`, 'null pobb.in/pob/ab12'],
  ])('%j is read as %j', (text, wanted) => {
    expect(addressOf(text)).toBe(wanted);
  });

  it('has one address per raw address of the table for its form, PoE2 first', () => {
    const forms = [...new Set(allSites().flatMap(({ links }) => links))];
    const addresses = forms.map((form) => {
      const read = readLink(`https://${form.replace('%1', 'ab12')}`);
      const links = read.ok ? [read.link, ...read.others] : [];
      expect(
        links.map(({ host, path }) => `${host}${path}`),
        form,
      ).toEqual([
        ...new Set(
          allSites()
            .filter((site) => site.links.includes(form))
            .map(({ raw }) => raw.replace('%1', 'ab12')),
        ),
      ]);
      return { form, askedAs: links.map(({ askedAs }) => askedAs) };
    });
    // Of today's table this is the one form with two.
    expect(addresses.filter(({ askedAs }) => askedAs.length > 1)).toEqual([
      { form: 'poe.ninja/pob/%1', askedAs: ['poe2', 'poe1'] },
    ]);
    expect(addresses.filter(({ askedAs }) => askedAs.length === 1 && askedAs[0] !== null)).toEqual(
      [],
    );
  });

  it('never leads to an address outside the table, whatever the text', () => {
    const piece = fc.oneof(
      fc.constantFrom('https://', 'http://', 'pob2://', 'pobb.in', 'poe.ninja', '/pob/', '/poe2'),
      fc.constantFrom(
        '/',
        '..',
        '.',
        '@',
        ':',
        '\\',
        '%2e',
        '%2f',
        '\t',
        '?',
        '#',
        'pobbin',
        'a',
        '\u{43E}',
        '\u{AD}',
        '\0',
      ),
      fc.string({ maxLength: 4 }),
    );
    let read = 0;
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 8 }), (pieces) => {
        const found = readLink(pieces.join(''));
        if (!found.ok) {
          return;
        }
        read += 1;
        const url = `https://${found.link.host}${found.link.path}`;
        expect(isRawHost(found.link.host)).toBe(true);
        expect(new URL(url).href).toBe(url);
        expect(found.link.path).toMatch(/^(?:\/[\w-]+)+$/u);
      }),
      { numRuns: 2000, seed: 43, examples: [[['https://', 'pobb.in', '/', 'a']]] },
    );
    expect(read).toBeGreaterThan(0);
  });
});

describe('a pob link', () => {
  it("is read by the word of PoB's lists and refused by any other", () => {
    const words = allSites().map(({ game, word }) => ({
      game,
      text: `${game === 'poe1' ? 'pob' : 'pob2'}://${word}/ab12`,
    }));
    expect(words).toHaveLength(16);
    for (const { game, text } of words) {
      expect(addressOf(text), text).toMatch(new RegExp(String.raw`^${game} \S+/ab12(?:/raw)?$`));
    }
    expect(addressOf('pob2://pobbin/ab12')).toBe('poe2 pobb.in/pob/ab12');
    expect(addressOf('pob2://pastebinproxy/ab12')).toBe('poe2 pastebin.com/raw/ab12');
    const refused = [
      'pob://poe2db/ab12',
      'pob2://poedb/ab12',
      'pob://evil/ab12',
      'pob://evil.example/ab12',
      'pob://pobb.in/ab12',
      'pob://POBBin/ab12',
      'pob://constructor/ab12',
      'pob3://pobbin/ab12',
      'pob:pobbin/ab12',
      String.raw`pob:\\pobbin\ab12`,
      'pob://user@pobbin/ab12',
      'pob://pobbin:1/ab12',
      'pob:///ab12',
    ];
    expect(refused.filter((text) => addressOf(text) !== 'link-unknown')).toEqual([]);
    const badIds = ['pob2://pobbin', 'pob2://pobbin/', 'pob2://pobbin/../ab12', 'pob://rentry/a/b'];
    expect(badIds.filter((text) => addressOf(text) !== 'needs-browser')).toEqual([]);
  });
});

const linkOf = (text: string): BuildSiteLink => {
  const read = readLink(text);
  if (!read.ok) {
    throw new Error(`the test's own link is refused: ${read.code}`);
  }
  return read.link;
};

describe('a redirect target', () => {
  it.each([
    ['https://pobb.in/pob/ab12', '/pob/ab12'],
    ['https://POBB.in/ab12', '/ab12'],
    ['//pobb.in/ab12', '/ab12'],
    ['/ab12', '/ab12'],
    ['/ab12?from=raw#top', '/ab12'],
  ])('%j on the same host with the same id is allowed', (location, path) => {
    const target = sameTarget(linkOf('https://pobb.in/ab12'), location);
    expect(target).toEqual({ path, host: 'pobb.in' });
  });

  it('of another host, shape or id has no path and names the host', () => {
    const link = linkOf('https://pobb.in/abc');
    const others = [`${HTTP}//pobb.in/abc`, '/pob/other', '/abc/', '/abc/../x', '/x/../abc', 'abc'];
    const locations = [...OTHER_HOSTS, ...others, '', 'https://', '/pob/abc/raw', '/%61bc'];
    expect(locations.filter((text) => sameTarget(link, text).path !== null)).toEqual([]);
    expect(sameTarget(link, 'https://evil.example/abc').host).toBe('evil.example');
    expect(sameTarget(link, `${HTTP}//pobb.in/abc`).host).toBe('pobb.in');
    expect(sameTarget(link, 'x://say "yes"/abc').host).toBe('an address without a readable host');
  });

  it('on the api host of a site does not lead back to its page host', () => {
    const link = linkOf('https://pob.codes/b/ab12');
    expect(sameTarget(link, 'https://pob.codes/b/ab12')).toEqual({ path: null, host: 'pob.codes' });
    expect(sameTarget(link, '/b/ab12').path).toBeNull();
    expect(sameTarget(link, '/ab12/raw').path).toBe('/ab12/raw');
  });
});
