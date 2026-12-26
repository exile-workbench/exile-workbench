// @layer module. S24 R19 (24.12.2026): the real windows of this desktop, read in process through koffi.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createOpenWindows, koffiOf } from './open-windows.ts';

const koffi = (): unknown => createRequire(import.meta.url)('koffi');

/** Services and all they start, a remote login's commands too, live in session 0, which has no desktop and no window of the shell. */
const isServiceSession = (): boolean => {
  const lib = koffiOf(koffi());
  const kernel32 = lib.load('kernel32.dll');
  const sessionOf = kernel32.func('__stdcall', 'ProcessIdToSessionId', 'int', [
    'uint32',
    lib.out(lib.pointer('uint32')),
  ]);
  const session = [-1];
  if (Number(sessionOf(process.pid, session)) === 0) {
    throw new Error('ProcessIdToSessionId failed');
  }
  return session[0] === 0;
};

describe('open windows', () => {
  // Needs a desktop: scripts/landing/skips.mjs names it.
  it.skipIf(isServiceSession())(
    "the shell's own Program Manager window is answered with its image and title, the same at a second read",
    () => {
      const read = createOpenWindows('Program Man', koffi);

      const seen = [read(), read()].map((list) =>
        list.ok ? list.value.map((w) => [w.image.toLowerCase(), w.title]) : list.error,
      );

      expect(seen).toEqual([
        [['explorer.exe', 'Program Manager']],
        [['explorer.exe', 'Program Manager']],
      ]);
    },
  );

  it('a title no window starts with answers an empty list, not a failure', () => {
    expect(createOpenWindows('no window of any program starts so', koffi)()).toEqual({
      ok: true,
      value: [],
    });
  });

  it('a koffi that does not load is asked for at the first read only, and that read answers its failure', () => {
    const asked: string[] = [];
    const read = createOpenWindows('Path of Exile', () => {
      asked.push('koffi');
      throw new Error('The specified module could not be found: koffi.node');
    });
    expect(asked).toEqual([]);

    expect(read()).toEqual({
      ok: false,
      error: 'The specified module could not be found: koffi.node',
    });
    expect(asked).toEqual(['koffi']);
  });
});
