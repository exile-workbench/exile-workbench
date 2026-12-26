// @layer unit. S32 R4, AC3: EXTENSION_ID is the id Chrome derives from EXTENSION_KEY.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EXTENSION_ID, EXTENSION_KEY } from './id.ts';

// Chrome's rule: SHA-256 of the decoded key, the first 32 hex digits, each digit 0-f mapped to a-p.
const derive = (key: string): string =>
  createHash('sha256')
    .update(Buffer.from(key, 'base64'))
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/gu, (digit) =>
      String.fromCharCode('a'.charCodeAt(0) + Number.parseInt(digit, 16)),
    );

describe('extension id', () => {
  it('EXTENSION_ID equals the first 16 bytes of sha256 of the decoded EXTENSION_KEY with each hex digit 0-f mapped to a-p, and is 32 letters a-p', () => {
    expect(EXTENSION_ID).toMatch(/^[a-p]{32}$/u);
    expect(EXTENSION_ID).toBe(derive(EXTENSION_KEY));
    expect(Buffer.from(EXTENSION_KEY, 'base64').toString('base64')).toBe(EXTENSION_KEY);
  });
});
