// @layer unit. S35 R4, AC4, S46 R1, D-S46-1: PoB2's login read per call through a fake of the fs adapter's two reads, never the machine's
// file; the refresh token only in an expired answer; the three values rewritten with every other byte kept.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  POB2_LOGIN_TEXT,
  readPob2Login,
  readPob2Pass,
  readPob2Version,
  withPob2Pass,
  type Pob2Files,
} from './pob2-login.ts';

const NOW = 1_800_000_000;
const TOKEN = 'TOKEN-CANARY-7f3a';
const REFRESH = 'REFRESH-CANARY-91be';
const DIR = join('C:', 'pob2', 'src');

const settings = (accounts: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2>\n\t<Mode mode="LIST"/>\n${accounts}\n</PathOfBuilding2>\n`;

const accounts = (expiry: string): string =>
  `\t<Accounts lastAccountName="Account1#0001" lastRealm="PC" lastToken="${TOKEN}" lastRefreshToken="${REFRESH}" tokenExpiry="${expiry}"/>`;

/** Files by name under DIR; a folder named `dir`; reads of the whole range answer the file's bytes. */
const fakeFiles = (
  texts: Readonly<Record<string, string | Uint8Array>>,
): { readonly files: Pob2Files; readonly reads: string[] } => {
  const reads: string[] = [];
  const byPath = new Map(Object.entries(texts).map(([name, text]) => [join(DIR, name), text]));
  return {
    reads,
    files: {
      kind: async (path) => {
        if (path === join(DIR, 'dir')) {
          return await Promise.resolve('dir');
        }
        return await Promise.resolve(byPath.has(path) ? 'file' : 'absent');
      },
      readRange: async (path, start, length) => {
        reads.push(path);
        const text = byPath.get(path) ?? '';
        const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
        return await Promise.resolve(bytes.subarray(start, start + length));
      },
    },
  };
};

const at = (name: string): string => join(DIR, name);

describe('PoB2 login', () => {
  it("null path, absent file, no Accounts, tokenExpiry abc and one second past each answer R4's text with no grant, an entity declaration is refused, the refresh token only in the expired answers", async () => {
    const { files } = fakeFiles({
      'no-accounts.xml': settings(''),
      'abc.xml': settings(accounts('abc')),
      'past.xml': settings(accounts(String(NOW - 1))),
      'now.xml': settings(accounts(String(NOW))),
      'entity.xml': `<?xml version="1.0"?>\n<!DOCTYPE x [<!ENTITY t "${TOKEN}">]>\n<PathOfBuilding2>\n\t<Accounts lastToken="&t;" tokenExpiry="${String(NOW + 60)}"/>\n</PathOfBuilding2>\n`,
      // Review W1: a DOCTYPE with a literal token is refused by the declaration check alone (no entity to unescape).
      'doctype.xml': `<?xml version="1.0"?>\n<!DOCTYPE PathOfBuilding2>\n<PathOfBuilding2>\n\t<Accounts lastToken="${TOKEN}" tokenExpiry="${String(NOW + 60)}"/>\n</PathOfBuilding2>\n`,
      'good.xml': settings(accounts(String(NOW + 1))),
    });

    const answers = [
      await readPob2Login(files, null, NOW),
      await readPob2Login(files, at('absent.xml'), NOW),
      await readPob2Login(files, at('no-accounts.xml'), NOW),
      await readPob2Login(files, at('abc.xml'), NOW),
      await readPob2Login(files, at('past.xml'), NOW),
      await readPob2Login(files, at('now.xml'), NOW),
      await readPob2Login(files, at('entity.xml'), NOW),
      await readPob2Login(files, at('doctype.xml'), NOW),
    ];
    const good = await readPob2Login(files, at('good.xml'), NOW);

    expect(answers).toEqual([
      { ok: false, failure: 'no-path' },
      { ok: false, failure: 'missing' },
      { ok: false, failure: 'missing' },
      { ok: false, failure: 'expired', refreshToken: REFRESH },
      { ok: false, failure: 'expired', refreshToken: REFRESH },
      { ok: false, failure: 'expired', refreshToken: REFRESH },
      { ok: false, failure: 'unreadable' },
      { ok: false, failure: 'unreadable' },
    ]);
    expect(POB2_LOGIN_TEXT['no-path']).toBe(
      "PoB2's settings path is not set: set agent.pob2Settings to PoB2's Settings.xml",
    );
    expect(POB2_LOGIN_TEXT.missing).toBe(
      'PoB2 holds no GGG login: open Path of Building 2, Import tab, log in once',
    );
    expect(POB2_LOGIN_TEXT.unreadable).toBe(
      "PoB2's GGG login could not be read: open Path of Building 2, Import tab, log in once",
    );
    expect(POB2_LOGIN_TEXT.expired).toBe(
      "PoB2's GGG login expired: open Path of Building 2, Import tab, log out and log in again, then press Import",
    );
    expect(good).toEqual({ ok: true, token: TOKEN, expiresAt: NOW + 1 });
    expect(JSON.stringify([answers.slice(0, 3), answers.slice(6), good])).not.toContain(REFRESH);
  });

  it('a file past 1 MiB, bytes that are no UTF-8, no XML, a folder and a bare ampersand answer could not be read; predefined escapes in the token are decoded', async () => {
    const { files, reads } = fakeFiles({
      'big.xml': settings(accounts(String(NOW + 60))) + ' '.repeat(1_048_577),
      'binary.xml': new Uint8Array([0x3c, 0xff, 0xfe]),
      'junk.xml': 'not xml at all',
      'amp.xml': settings(`\t<Accounts tokenExpiry="${String(NOW + 60)}" lastToken="a&b"/>`),
      'escaped.xml': settings(
        `\t<Accounts tokenExpiry = '${String(NOW + 60)}' lastToken="a&amp;b&#65;&#x42;"/>`,
      ),
    });

    const refused = [
      await readPob2Login(files, at('big.xml'), NOW),
      await readPob2Login(files, at('binary.xml'), NOW),
      await readPob2Login(files, at('junk.xml'), NOW),
      await readPob2Login(files, at('dir'), NOW),
      await readPob2Login(files, at('amp.xml'), NOW),
    ];

    expect(refused.map((r) => (r.ok ? 'ok' : r.failure))).toEqual([
      'unreadable',
      'unreadable',
      'unreadable',
      'unreadable',
      'unreadable',
    ]);
    expect(await readPob2Login(files, at('escaped.xml'), NOW)).toEqual({
      ok: true,
      token: 'a&bAB',
      expiresAt: NOW + 60,
    });
    expect(reads).not.toContain(at('dir'));
  });

  it('an expired pass with no or an empty lastRefreshToken carries refreshToken null', async () => {
    const { files } = fakeFiles({
      'none.xml': settings(`\t<Accounts lastToken="${TOKEN}" tokenExpiry="1"/>`),
      'empty.xml': settings(
        `\t<Accounts lastToken="${TOKEN}" lastRefreshToken="" tokenExpiry="1"/>`,
      ),
    });

    expect([
      await readPob2Login(files, at('none.xml'), NOW),
      await readPob2Login(files, at('empty.xml'), NOW),
    ]).toEqual([
      { ok: false, failure: 'expired', refreshToken: null },
      { ok: false, failure: 'expired', refreshToken: null },
    ]);
  });

  it('withPob2Pass replaces the three values and keeps every other byte: a BOM, CRLF, a comment, single quotes, odd spacing, other attributes and Cyrillic', () => {
    const before = (token: string, refresh: string, expiry: string): string =>
      `\uFEFF<?xml version="1.0"?>\r\n<!-- a comment lastToken="x" -->\r\n<PathOfBuilding2>\r\n\t<Mode mode="LIST"/>\r\n` +
      `\t<Accounts  lastAccountName="Акаунт#0001"\r\n\t\tlastToken = '${token}' lastRealm="PC"\tlastRefreshToken="${refresh}"   tokenExpiry="${expiry}" />\r\n` +
      `</PathOfBuilding2>\r\n`;
    const pass = {
      lastToken: 'NEW-ACCESS-a&b',
      lastRefreshToken: 'NEW-REFRESH-c"d',
      tokenExpiry: '1800003600',
    };

    const after = withPob2Pass(before(TOKEN, REFRESH, '1'), pass);

    expect(after).toBe(before('NEW-ACCESS-a&amp;b', 'NEW-REFRESH-c&quot;d', '1800003600'));
    expect(readPob2Pass(after ?? '')).toEqual(pass);
  });

  it('withPob2Pass answers null and adds nothing when an attribute is missing, written twice or the tag is not closed', () => {
    const pass = { lastToken: 'A-12345678', lastRefreshToken: 'R-12345678', tokenExpiry: '9' };
    const texts = [
      settings(`\t<Accounts lastToken="a" tokenExpiry="1"/>`),
      settings(`\t<Accounts lastToken="a" lastRefreshToken="r"/>`),
      settings(`\t<Accounts lastToken="a" lastRefreshToken="r" tokenExpiry="1" lastToken="b"/>`),
      settings(''),
      '<PathOfBuilding2><Accounts lastToken="a" lastRefreshToken="r" tokenExpiry="1"',
    ];

    expect(texts.map((text) => withPob2Pass(text, pass))).toEqual([null, null, null, null, null]);
    expect(readPob2Pass(texts[0] ?? '')).toBeNull();
  });

  it('property (review W4): any other attributes, order, spacing, quotes and text around: write then read gives the three values, and writing the old ones back gives the file byte for byte', () => {
    const plain = fc.stringMatching(/^[A-Za-z0-9-]{8,32}$/);
    const pass = fc.record({
      lastToken: fc.stringMatching(/^[\x21-\x7e]{8,40}$/),
      lastRefreshToken: fc.stringMatching(/^[\x21-\x7e]{8,40}$/),
      tokenExpiry: fc.stringMatching(/^\d{1,12}$/),
    });
    const other = fc.tuple(fc.stringMatching(/^x[a-z]{0,7}$/), fc.stringMatching(/^[\w #]{0,10}$/));
    const pairs = fc
      .tuple(plain, plain, fc.stringMatching(/^\d{1,12}$/), fc.array(other, { maxLength: 4 }))
      .chain(([token, refresh, expiry, others]) =>
        fc.shuffledSubarray(
          [
            ...others,
            ['lastToken', token],
            ['lastRefreshToken', refresh],
            ['tokenExpiry', expiry],
          ] as const,
          { minLength: others.length + 3 },
        ),
      );
    const space = fc.constantFrom(' ', '\t', '\r\n\t', '  ');
    const around = fc.tuple(
      fc.string().filter((s) => !s.includes('<')),
      fc.string(),
      space,
      fc.constantFrom('"', "'"),
    );

    fc.assert(
      fc.property(pairs, around, pass, (attrs, [before, after, gap, quote], next) => {
        const body = attrs.map(([name, value]) => `${name}=${quote}${value}${quote}`).join(gap);
        const xml = `${before}<Accounts${gap}${body}${gap}/>${after}`;
        const value = (name: string): string => attrs.find(([n]) => n === name)?.[1] ?? '';
        const old = {
          lastToken: value('lastToken'),
          lastRefreshToken: value('lastRefreshToken'),
          tokenExpiry: value('tokenExpiry'),
        };

        const written = withPob2Pass(xml, next);

        expect(readPob2Pass(written ?? '')).toEqual(next);
        expect(withPob2Pass(written ?? '', old)).toBe(xml);
      }),
    );
  });

  it('the version is the manifest beside src, 2 without a manifest, a null path or a version that is not digits and dots', async () => {
    const manifest = join(DIR, '..', 'manifest.xml');
    const read = async (text: string | null): Promise<string> => {
      const files: Pob2Files = {
        kind: async (path) =>
          await Promise.resolve(path === manifest && text !== null ? 'file' : 'absent'),
        readRange: async () => await Promise.resolve(new TextEncoder().encode(text ?? '')),
      };
      return await readPob2Version(files, at('Settings.xml'));
    };

    expect(await read(null)).toBe('2');
    expect(await readPob2Version(fakeFiles({}).files, null)).toBe('2');
    expect(
      await read(
        "<?xml version='1.0' encoding='UTF-8'?>\n<PoBVersion>\n\t<Version number=\"0.23.1\" />\n</PoBVersion>\n",
      ),
    ).toBe('0.23.1');
    expect(await read('<PoBVersion><Version number="1.0 (x)"/></PoBVersion>')).toBe('2');
  });
});
