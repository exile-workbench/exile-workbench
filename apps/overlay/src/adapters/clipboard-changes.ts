// Adapter: Windows' count of clipboard changes and whether a text lies there, read in process from user32 through koffi (S6 R55): a call takes 0.3 us, opens no clipboard and reads no content. Exports createClipboardChanges.
import type { Result } from '@exile-workbench/contracts';
import { failureOf } from '../main/error-text.ts';
import type { ClipboardChanges } from '../main/item-copy.ts';
import { builtKoffi, koffiOf } from './open-windows.ts';

const FINEST_TIMER_MS = 1;
/** Windows makes it of a text in any other encoding too. */
const CF_UNICODETEXT = 13;

const bindWin32 = (loaded: unknown): ClipboardChanges => {
  const koffi = koffiOf(loaded);
  const user32 = koffi.load('user32.dll');
  const sequence = user32.func('__stdcall', 'GetClipboardSequenceNumber', 'uint32', []);
  const isAvailable = user32.func('__stdcall', 'IsClipboardFormatAvailable', 'int', ['uint32']);
  const winmm = koffi.load('winmm.dll');
  const begin = winmm.func('__stdcall', 'timeBeginPeriod', 'uint32', ['uint32']);
  const end = winmm.func('__stdcall', 'timeEndPeriod', 'uint32', ['uint32']);
  return {
    count: () => Number(sequence()),
    hasText: () => Number(isAvailable(CF_UNICODETEXT)) !== 0,
    fineTimers: () => {
      begin(FINEST_TIMER_MS);
      return () => Number(end(FINEST_TIMER_MS));
    },
  };
};

/**
 * The count, or why it cannot be bound. `loadKoffi` runs inside the guard: a koffi that does not load never fails the start.
 * @public imported by the patched HostClipboard.ts (apt/0004), outside knip's view.
 */
export const createClipboardChanges = (
  loadKoffi: () => unknown = builtKoffi,
): Result<ClipboardChanges, string> => {
  try {
    return { ok: true, value: bindWin32(loadKoffi()) };
  } catch (e) {
    return failureOf(e);
  }
};
