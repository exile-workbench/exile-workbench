// @layer unit. S16 R52, AC54: which addresses the login window's top frame and its pop-ups may open, which page counts as past the login, and that only a host is ever named.
import { describe, expect, it } from 'vitest';
import {
  hostOf,
  isPastLogin,
  mayPopUp,
  mayShow,
  TRADE_LOGIN,
  typedAddress,
} from './login-places.ts';

const { site, providerOrigins } = TRADE_LOGIN;
const [steam, epic] = providerOrigins;

describe('login places', () => {
  it('the top frame may show the site and the two providers and nothing that only looks like them', () => {
    const shown = [`${site}/login`, `${site}/my-account`, `${steam}/oauth/login?x=1`, `${epic}/id`];
    expect(shown.filter((url) => !mayShow(TRADE_LOGIN, url))).toEqual([]);

    const host = new URL(site).host;
    const foreign = [
      site.replace('https', 'http'),
      `${site}:8443/login`,
      `${site}.evil.example/login`,
      `https://${host}@evil.example/login`,
      `https://user@${host}/login`,
      `https://evil${host}/login`,
      `https://evil.example/?next=${site}`,
      `https://evil.example/#${site}`,
      'https://store.steampowered.com/',
      'about:blank',
      'file:///C:/Windows/win.ini',
      `data:text/html,<a href="${site}">`,
      'steam://run/1',
      'blob:null/1',
      `blob:${site}/1`,
      `blob:${steam}/1`,
      `filesystem:${site}/temporary/1`,
      '',
    ];
    expect(
      foreign.filter((url) => mayShow(TRADE_LOGIN, url) || mayPopUp(TRADE_LOGIN, url)),
    ).toEqual([]);
  });

  it('a pop-up opens on a provider only, not on the site', () => {
    expect(mayPopUp(TRADE_LOGIN, `${steam}/oauth/login`)).toBe(true);
    expect(mayPopUp(TRADE_LOGIN, `${site}/login`)).toBe(false);
  });

  it('the login page, its sub-pages and a provider are not past the login, an account page is', () => {
    const before = [
      `blob:${site}/1`,
      `${site}/login`,
      `${site}/LOGIN/steam-auth?x=1`,
      `${steam}/my-account`,
      'nope',
    ];
    expect(before.filter((url) => isPastLogin(TRADE_LOGIN, url))).toEqual([]);
    expect(isPastLogin(TRADE_LOGIN, `${site}/my-account`)).toBe(true);
    expect(isPastLogin(TRADE_LOGIN, `${site}/loginhelp`)).toBe(true);
  });

  it('R59: a typed address of the site is read with no scheme, with spaces and with http, and nothing else becomes a place', () => {
    const link = `${site}/reset/token123?code=abc`;
    const bare = link.replace('https://', '');
    for (const typed of [link, `  ${link}\n`, bare, `http://${bare}`, `HTTP://${bare}`]) {
      expect(typedAddress(TRADE_LOGIN, typed)).toBe(link);
    }
    const foreign = [
      '',
      'reset my password',
      'javascript:alert(1)',
      'file:///C:/Windows/win.ini',
      `data:text/html,${site}`,
      `blob:${site}/1`,
      `evil.example/${new URL(site).host}`,
      'http://evil.example/',
      `user@${bare}`,
    ];
    expect(foreign.filter((t) => mayShow(TRADE_LOGIN, typedAddress(TRADE_LOGIN, t)))).toEqual([]);
  });

  it('a refused address is named by its host alone', () => {
    expect(hostOf('https://evil.example:8443/reset/token123?code=abc#frag')).toBe(
      'evil.example:8443',
    );
    expect(hostOf('about:blank')).toBe('an address without a host');
  });
});
