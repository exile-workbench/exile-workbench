// Test double: the meta store of a kept value over a map, which can be busy (no read) or full (no write).
import type { BaseContext } from './define-module.ts';

export const metaRows = (rows = new Map<string, string>()) => {
  const disk = { busy: false, full: false };
  const meta: Pick<BaseContext['store']['meta'], 'get' | 'putDurable'> = {
    get: (key) =>
      disk.busy
        ? { ok: false, error: { code: 'store.read', detail: 'SQLITE_BUSY' } }
        : { ok: true, value: rows.get(key) ?? null },
    putDurable: async (key, value) => {
      if (disk.full) {
        throw new Error('SQLITE_FULL');
      }
      await Promise.resolve(rows.set(key, value));
    },
  };
  return { rows, disk, meta };
};
