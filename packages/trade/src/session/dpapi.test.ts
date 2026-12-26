// @layer module. R27: the real DPAPI of this Windows user through koffi (S7 SP2).
import { describe, expect, it } from 'vitest';
import { createKoffiDpapi } from './dpapi.ts';

const BLOB_LENGTH = 262;
const FLIPPED_AT = [0, 131, 261] as const;

describe('dpapi', () => {
  it('real CryptProtectData on 32 random bytes round-trips through CryptUnprotectData, the blob differs from the plain bytes, and one bit flipped at bytes 0, 131 and 261 of the 262-byte blob returns null', () => {
    const dpapi = createKoffiDpapi();
    const plain = crypto.getRandomValues(new Uint8Array(32));

    const sealed = dpapi.protect(plain);
    expect(sealed).toHaveLength(BLOB_LENGTH);
    expect(Buffer.from(sealed).includes(Buffer.from(plain))).toBe(false);
    expect(dpapi.unprotect(sealed)).toEqual(plain);

    for (const at of FLIPPED_AT) {
      const changed = Uint8Array.from(sealed);
      changed[at] = (changed[at] ?? 0) ^ 0x01;
      expect(dpapi.unprotect(changed), `bit flipped at byte ${String(at)}`).toBeNull();
    }
  });
});
