// @layer unit. S14 AC22, R19: the page reads its token from the meta once, removes the element, and keeps it out of storage and the URL.
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readToken } from './token.ts';

const TOKEN = 'ab'.repeat(32);

describe('readToken', () => {
  it('answers the meta token, removes the element, and no storage key or location part holds it', () => {
    document.head.innerHTML = `<meta name="ew-token" content="${TOKEN}">`;

    expect(readToken(document)).toBe(TOKEN);
    expect(document.querySelector('meta[name="ew-token"]')).toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    // A later read answers the held copy, the DOM no longer holds it.
    expect(readToken(document)).toBe(TOKEN);

    const stored = [localStorage, sessionStorage].flatMap((storage) =>
      Array.from({ length: storage.length }, (_, i) => {
        const key = storage.key(i) ?? '';
        return `${key}=${storage.getItem(key) ?? ''}`;
      }),
    );
    expect(stored.filter((entry) => entry.includes(TOKEN))).toEqual([]);
    expect(document.cookie).not.toContain(TOKEN);
    expect(
      [location.href, location.hash, location.search, location.pathname].filter((part) =>
        part.includes(TOKEN),
      ),
    ).toEqual([]);
  });
});
