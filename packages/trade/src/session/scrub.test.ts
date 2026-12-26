// @layer unit. The secret scrub (ADR-0009): a value too short to be a session is never scrubbed out of every body.
import { describe, expect, it } from 'vitest';
import { scrub, scrubBytes } from './scrub.ts';

describe('scrub', () => {
  it('a 1-character secret leaves a body unchanged, an 8-character one is replaced', () => {
    const body = '{"a":"x 12345678 x"}';
    expect(scrub(body, ['x'])).toBe(body);
    expect(new TextDecoder().decode(scrubBytes(new TextEncoder().encode(body), ['x']))).toBe(body);
    expect(scrub(body, ['12345678'])).toBe('{"a":"x <redacted> x"}');
  });
});
