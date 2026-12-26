// @layer unit. S38 R19: the pack refuses to build while a process runs this checkout's daemon from apps/daemon/dist, and a listing that fails, times out or does not show the pack itself did not run, never a pass.
import { describe, expect, it } from 'vitest';
import { refuseLiveDaemon } from './live-daemon.mjs';
import { DidNotRun } from './smoke-vision.mjs';

const ROOT = 'C:\\checkout\\ew';
const SELF = 4242;
const PACK = `${String(SELF)}\tnode scripts\\pack-installer.mjs\r\n`;

describe("the pack's live daemon guard", () => {
  it.each([
    `"C:\\checkout\\ew\\tools\\node\\node.exe" C:\\checkout\\ew\\apps\\daemon\\dist\\daemon.mjs --port 17860`,
    'node c:/Checkout/EW/apps/daemon/dist/daemon.mjs',
  ])("refuses while a node process runs the checkout's dist: %s", (line) => {
    const run = () => ({ stdout: `${PACK}17\t${line}\r\n`, status: 0 });
    expect(() => {
      refuseLiveDaemon(ROOT, run, SELF);
    }).toThrow(DidNotRun);
    expect(() => {
      refuseLiveDaemon(ROOT, run, SELF);
    }).toThrow(
      new DidNotRun(
        "process 17 runs this checkout's apps\\daemon\\dist: the build would rewrite the files it uses. Fix: pack in a separate worktree",
      ),
    );
  });

  it("passes with node processes of another checkout's dist or of other scripts", () => {
    const run = () => ({
      stdout: `${PACK}17\tnode C:\\other\\ew\\apps\\daemon\\dist\\daemon.mjs\r\n18\tnode C:\\checkout\\ew\\apps\\daemon\\src\\x.ts\r\n19\t\r\n`,
      status: 0,
    });
    expect(refuseLiveDaemon(ROOT, run, SELF)).toBe(4);
  });

  it.each([
    { ran: { stdout: '', status: 1 }, why: 'the listing exited 1' },
    { ran: { stdout: PACK, status: null }, why: 'the listing exited null' },
    { ran: { stdout: '', status: 0 }, why: 'the listing does not show the pack itself' },
    {
      ran: { stdout: '17\tnode x.mjs\r\n', status: 0 },
      why: 'the listing does not show the pack itself',
    },
  ])('a listing where "$why" could not check', ({ ran, why }) => {
    expect(() => {
      refuseLiveDaemon(ROOT, () => ran, SELF);
    }).toThrow(DidNotRun);
    expect(() => {
      refuseLiveDaemon(ROOT, () => ran, SELF);
    }).toThrow(
      new DidNotRun(`could not check for a daemon running from apps\\daemon\\dist: ${why}`),
    );
  });
});
