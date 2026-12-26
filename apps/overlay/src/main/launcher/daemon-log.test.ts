// @layer unit. S16 R26, R29 (amended 09.12.2026): the daemon's log as an exit's cause: only lines since the spawn count, the last one names the cause with its error, a `stopping` line marks a stop the daemon made itself.
import { describe, expect, it } from 'vitest';
import { parseLogTail, privateText, readDaemonLog } from './daemon-log.ts';

const line = (time: number, msg: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ level: 30, time, msg, ...extra });

describe('daemon log', () => {
  it('reads only the lines written since the spawn, the last with its error, and a stopping line of an earlier run does not count', () => {
    const tail = [
      'partial line of an earlier write"}',
      line(100, 'stopping', { reason: 'shutdown' }),
      line(500, 'listening'),
      line(600, 'fatal', { level: 60, err: { message: 'database disk image is malformed' } }),
      '',
    ].join('\n');

    expect(parseLogTail(tail, 400)).toEqual({
      lastLine: 'fatal: database disk image is malformed',
      stopping: false,
    });
    expect(parseLogTail(tail, 50).stopping).toBe(true);
    expect(parseLogTail(tail, 700)).toEqual({ lastLine: null, stopping: false });
  });

  it("reads the UTC day's file and adds nothing when it cannot be read", () => {
    const paths: string[] = [];
    const read = readDaemonLog({
      dataDir: 'C:\\ew-data',
      sinceMs: 0,
      nowMs: Date.UTC(2026, 11, 9, 23, 30),
      readTail: (path) => {
        paths.push(path);
        return { ok: false, error: 'ENOENT' };
      },
    });

    expect(paths).toEqual(['C:\\ew-data\\logs\\daemon-2026-12-09.jsonl']);
    expect(read).toEqual({ lastLine: null, stopping: false });
  });

  it("W6: a log line's profile paths leave as %LOCALAPPDATA% and %USERPROFILE%, never with the Windows user name", () => {
    const home = {
      localAppData: 'C:\\Users\\jdoe\\AppData\\Local',
      userProfile: 'C:\\Users\\jdoe',
    };
    const line = JSON.stringify({
      time: 5,
      msg: 'store open failed',
      err: {
        message:
          'EBUSY: c:\\users\\JDOE\\AppData\\Local\\ExileWorkbench\\store.db, C:/Users/jdoe/Desktop/x.txt',
      },
    });
    const read = readDaemonLog({
      dataDir: 'C:\\ew-data',
      sinceMs: 0,
      nowMs: 0,
      readTail: () => ({ ok: true, value: line }),
      env: home,
    });

    expect(read.lastLine).toBe(
      'store open failed: EBUSY: %LOCALAPPDATA%\\ExileWorkbench\\store.db, %USERPROFILE%/Desktop/x.txt',
    );
    expect(privateText('C:\\Users\\jdoe\\AppData\\Local\\ExileWorkbench', home)).toBe(
      '%LOCALAPPDATA%\\ExileWorkbench',
    );
  });
});
