// @layer module. S6 R55, AC65: Windows' own count of clipboard changes, read in process through koffi. No content is read and nothing is written.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createClipboardChanges } from './clipboard-changes.ts';

const koffi = (): unknown => createRequire(import.meta.url)('koffi');

describe('clipboard changes', () => {
  it("the real count binds, a whole number, and Windows takes the fine timers' end", () => {
    const changes = createClipboardChanges(koffi);

    expect(changes.ok && Number.isSafeInteger(changes.value.count())).toBe(true);
    expect(changes.ok && changes.value.fineTimers()()).toBe(0);
  });
});
