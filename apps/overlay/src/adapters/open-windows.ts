// Adapter: the open windows of this desktop, read in process from user32 and kernel32 through koffi (S24 R19, 24.12.2026): a read costs a few milliseconds and starts no process, so the overlay may poll it while he plays. Exports createOpenWindows, koffiOf and builtKoffi.
import { createRequire } from 'node:module';
import { win32 } from 'node:path';
import type koffiModule from 'koffi';
import { failureOf } from '../main/error-text.ts';
import type { OpenWindows } from '../main/game-choice/detect.ts';

type Koffi = typeof koffiModule;

const isKoffi = (loaded: unknown): loaded is Koffi =>
  typeof loaded === 'object' && loaded !== null && 'load' in loaded;

/** The koffi of the built overlay. __filename: the built main.js, beside whose node_modules koffi lies. */
export const builtKoffi = (): unknown => createRequire(__filename)('koffi');

/** The loaded module as koffi; throws when it is something else. */
export const koffiOf = (loaded: unknown): Koffi => {
  if (!isKoffi(loaded)) {
    throw new Error('koffi has no load');
  }
  return loaded;
};

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TITLE_CHARS = 512;
/** The longest path Windows gives. */
const PATH_CHARS = 32_767;
const UTF16_BYTES = 2;

type Win32 = {
  /** The top-level windows' handles as one call saw them, hidden ones too. */
  readonly windows: () => readonly unknown[];
  readonly titleOf: (window: unknown) => string;
  /** The file name of the window's program, '' when Windows does not tell it. */
  readonly imageOf: (window: unknown) => string;
};

const bindWin32 = (loaded: unknown): Win32 => {
  const koffi = koffiOf(loaded);
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const visitor = koffi.pointer(koffi.proto('__stdcall', 'int', ['void *', 'intptr_t']));
  const enumWindows = user32.func('__stdcall', 'EnumWindows', 'int', [visitor, 'intptr_t']);
  // Not GetWindowTextW: for a window of this process on another thread that one sends a message and may wait for ever.
  const windowText = user32.func('__stdcall', 'InternalGetWindowText', 'int', [
    'void *',
    'void *',
    'int',
  ]);
  const windowProcess = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
    'void *',
    koffi.out(koffi.pointer('uint32')),
  ]);
  const openProcess = kernel32.func('__stdcall', 'OpenProcess', 'void *', [
    'uint32',
    'int',
    'uint32',
  ]);
  const imageName = kernel32.func('__stdcall', 'QueryFullProcessImageNameW', 'int', [
    'void *',
    'uint32',
    'void *',
    koffi.inout(koffi.pointer('uint32')),
  ]);
  const closeHandle = kernel32.func('__stdcall', 'CloseHandle', 'int', ['void *']);
  const title = Buffer.alloc(TITLE_CHARS * UTF16_BYTES);

  return {
    windows: () => {
      const found: unknown[] = [];
      const visit = (window: unknown): number => found.push(window);
      if (enumWindows(visit, 0) === 0) {
        throw new Error('EnumWindows failed');
      }
      return found;
    },
    titleOf: (window) => {
      const length = Number(windowText(window, title, TITLE_CHARS));
      return title.toString('utf16le', 0, length * UTF16_BYTES);
    },
    imageOf: (window) => {
      const processId = [0];
      windowProcess(window, processId);
      const process: unknown = openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, processId[0]);
      if (process === null) {
        return '';
      }
      const path = Buffer.alloc(PATH_CHARS * UTF16_BYTES);
      const length = [PATH_CHARS];
      const told = Number(imageName(process, 0, path, length)) !== 0;
      closeHandle(process);
      return told
        ? win32.basename(path.toString('utf16le', 0, (length[0] ?? 0) * UTF16_BYTES))
        : '';
    },
  };
};

/**
 * Reads the open windows whose title starts with `titled`, each with its program's file name. `loadKoffi` runs at the first
 * read, inside its guard: a koffi that does not load fails the read, never the overlay's start.
 */
export const createOpenWindows = (titled: string, loadKoffi: () => unknown): OpenWindows => {
  const bound: { win32: Win32 | null } = { win32: null };
  return () => {
    try {
      const api = (bound.win32 ??= bindWin32(loadKoffi()));
      const value = api
        .windows()
        .map((window) => ({ window, title: api.titleOf(window) }))
        .filter(({ title }) => title.startsWith(titled))
        .map(({ window, title }) => ({ image: api.imageOf(window), title }));
      return { ok: true, value };
    } catch (e) {
      return failureOf(e);
    }
  };
};
