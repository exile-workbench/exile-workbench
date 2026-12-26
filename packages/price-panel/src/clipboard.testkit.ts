// The page's clipboard as a test reads it. Exports clipboardWrites.
import { vi } from 'vitest';

/** Every text written from now on; the test file restores its mocks after each test. */
export const clipboardWrites = (): readonly string[] => {
  const writes: string[] = [];
  vi.spyOn(globalThis.navigator.clipboard, 'writeText').mockImplementation(async (text) => {
    writes.push(text);
    return Promise.resolve();
  });
  return writes;
};
