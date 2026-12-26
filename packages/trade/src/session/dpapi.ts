// S3 R27, S7 SP2: DPAPI user scope through koffi. Both output blobs are copied out, then LocalFree'd.
import type { Result } from '@exile-workbench/contracts';
import koffi from 'koffi';
import type { Dpapi } from './types.ts';

const CRYPTPROTECT_UI_FORBIDDEN = 0x1;
const ERROR_INVALID_DATA = 13;

type Blob = { cbData: number; pbData: unknown };

export const createKoffiDpapi = (): Dpapi => {
  const blob = koffi.struct({ cbData: 'uint32', pbData: 'void *' });
  const blobIn = koffi.pointer(blob);
  const blobOut = koffi.out(koffi.pointer(blob));
  const crypt32 = koffi.load('crypt32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  // BOOL Crypt*Data(in, descr, entropy, reserved, prompt, flags, out): descr is LPCWSTR or LPWSTR*.
  const args = [blobIn, 'void *', blobIn, 'void *', 'void *', 'uint32', blobOut];
  const protectData = crypt32.func('__stdcall', 'CryptProtectData', 'int', args);
  const unprotectData = crypt32.func('__stdcall', 'CryptUnprotectData', 'int', args);
  const localFree = kernel32.func('__stdcall', 'LocalFree', 'void *', ['void *']);
  // koffi's errno() reads 0 on Windows (SP2): the last error comes from kernel32 itself.
  const getLastError = kernel32.func('__stdcall', 'GetLastError', 'uint32', []);

  // The copied output bytes, or the GetLastError code of a call that returned 0.
  const call = (
    fn: (...a: unknown[]) => unknown,
    input: Uint8Array,
  ): Result<Uint8Array, number> => {
    const out: Blob = { cbData: 0, pbData: null };
    const ok = fn(
      { cbData: input.length, pbData: input },
      null,
      null,
      null,
      null,
      CRYPTPROTECT_UI_FORBIDDEN,
      out,
    );
    if (ok === 0) {
      return { ok: false, error: Number(getLastError()) };
    }
    try {
      return { ok: true, value: new Uint8Array(koffi.view(out.pbData, out.cbData)).slice() };
    } finally {
      localFree(out.pbData);
    }
  };

  return {
    protect: (plain) => {
      const result = call(protectData, plain);
      if (!result.ok) {
        throw new Error(`CryptProtectData failed: GetLastError ${String(result.error)}`);
      }
      return result.value;
    },
    unprotect: (sealed) => {
      const result = call(unprotectData, sealed);
      if (result.ok) {
        return result.value;
      }
      if (result.error === ERROR_INVALID_DATA) {
        return null;
      }
      throw new Error(`CryptUnprotectData failed: GetLastError ${String(result.error)}`);
    },
  };
};
