// @layer unit. S38 R17: the daemon's place file names its own process and folder as the overlay's schema reads it, and a refused write is one log line, never a failed start. Fake fs.
import { win32 } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { DAEMON_PLACE_FILE, DaemonPlaceSchema } from '@exile-workbench/contracts/daemon-place';
import { describe, expect, it } from 'vitest';
import { writePlace } from './place.ts';

describe('writePlace', () => {
  it('writes this process and its folder into the data folder', async () => {
    const files = new Map<string, string>();
    await writePlace('D:\\ew', 'D:\\app\\current\\daemon', {
      fs: {
        writeBytes: async (path, bytes) => {
          files.set(win32.basename(path), Buffer.from(bytes).toString('utf8'));
          return Promise.resolve();
        },
      },
      warn: () => undefined,
    });
    const text = files.get(DAEMON_PLACE_FILE) ?? '';
    expect(parseJson(text, DaemonPlaceSchema, DAEMON_PLACE_FILE)).toEqual({
      ok: true,
      value: { pid: process.pid, dir: 'D:\\app\\current\\daemon' },
    });
  });

  it('a refused write is logged and the start goes on', async () => {
    const warned: string[] = [];
    await writePlace('D:\\ew', 'D:\\app', {
      fs: { writeBytes: async () => Promise.reject(new Error('disk full')) },
      warn: ({ why }, message) => warned.push(`${message}: ${why}`),
    });
    expect(warned).toEqual(['daemon-place.json not written: disk full']);
  });
});
