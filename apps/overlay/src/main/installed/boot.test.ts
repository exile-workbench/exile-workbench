// @layer unit. S38 R11, R12, AC8: each of Velopack's four arguments ends with exit 0 at once and never loads the main module, every other start loads it once. Fakes only.
import { describe, expect, it } from 'vitest';
import { boot, velopackArgument, type BootHost } from './boot.ts';

const world = (args: readonly string[]) => {
  const calls: string[] = [];
  const host: BootHost = {
    args,
    leaveInstallFolder: () => calls.push('leave'),
    nameToWindows: () => calls.push('name'),
    exit: (code) => calls.push(`exit ${String(code)}`),
  };
  boot(() => calls.push('load'), host);
  return calls;
};

describe('boot', () => {
  it('each Velopack argument exits 0 and does nothing else', () => {
    for (const name of [
      '--veloapp-install',
      '--veloapp-updated',
      '--veloapp-obsolete',
      '--veloapp-uninstall',
    ]) {
      expect(world([name, '0.1.0']), name).toEqual(['exit 0']);
    }
  });

  it("a user's start leaves the install folder, names itself and loads the main module at once, a game switch's relaunch too", () => {
    for (const args of [[], ['--game=poe2']]) {
      expect(velopackArgument(args)).toBeNull();
      expect(world(args)).toEqual(['leave', 'name', 'load']);
    }
  });
});
