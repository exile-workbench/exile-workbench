// @layer e2e. S40 R1, AC39: the shared Lua host on the real PoB, one child process per host.
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';

const VENDOR = join(import.meta.dirname, '../../../../vendor');
const HOST = pathToFileURL(join(import.meta.dirname, 'lua-host.ts')).href;
const BOOT_MS = loadScaledMs(30_000);

const PRELUDE = `
import { readFileSync } from 'node:fs';
import { bootFile, openLua } from ${JSON.stringify(HOST)};
const dir = process.argv[1];
const boot = () => {
  const host = openLua(dir);
  host.run(readFileSync(bootFile()), 'boot.lua');
  return host;
};
const lua = (host, code) => host.run(Buffer.from(code), 'test').toString();
const say = (line) => process.stdout.write(line + '\\n');
const refusal = (run) => { try { run(); return 'no refusal'; } catch (e) { return e.name + ': ' + e.message; } };
`;

type Ended = { readonly code: unknown; readonly lines: readonly string[]; readonly errors: string };

// The script runs in a process of its own: PoB takes the whole process.
const inChild = async (pob: string, script: string): Promise<Ended> => {
  const args = ['--input-type=module', '--eval', PRELUDE + script, pob];
  const child = spawnTracked(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const { stdout, stderr } = child;
  if (stdout === null || stderr === null) {
    throw new Error('the child has no output pipes');
  }
  const closed = once(child, 'close');
  const [out, errors] = await Promise.all([text(stdout), text(stderr)]);
  await closed;
  return { code: child.exitCode, lines: out.trimEnd().split('\n'), errors };
};

// Each write call of Lua on one name in PoB's working folder, then what was counted and whether a read still works.
const WRITES = `
const host = boot();
say(lua(host, 'return liveTargetVersion .. " " .. main.mode'));
say(lua(host, [
  'local before, refused = #EW_WRITES, 0',
  'for _, mode in ipairs({ "w", "wb", "a", "r+", "w+b" }) do',
  '  if io.open("ew-probe.txt", mode) == nil then refused = refused + 1 end',
  'end',
  'if os.remove("ew-probe.txt") == nil then refused = refused + 1 end',
  'if os.rename("ew-probe.txt", "ew-probe-2.txt") == nil then refused = refused + 1 end',
  'if os.execute("rem") == nil then refused = refused + 1 end',
  'for _, open in ipairs({ io.popen, io.output, io.tmpfile }) do',
  '  if open("NUL") == nil then refused = refused + 1 end',
  'end',
  'if not pcall(require, "ffi") then refused = refused + 1 end',
  'assert(io.open("Launch.lua", "r")):close()',
  'return refused .. " refused, " .. (#EW_WRITES - before) .. " counted"',
].join('\\n')));
`;

const PRINTS = `
const host = boot();
lua(host, 'for i = 1, 450 do print("line " .. i) end');
say(lua(host, 'return #EW_LOG .. ", " .. EW_LOG[1] .. ", " .. EW_LOG[#EW_LOG]'));
`;

// PoB's own lines alone: its boot prints no error and ends with this one.
const BOOTED: unknown = expect.stringMatching(
  /^Loading main script\.{3}\r?\n(?!.*error)[\s\S]*Rares loaded\r?\n/i,
);
const ALL_PRINTED: unknown = expect.stringMatching(
  /\nline 1\r?\nline 2\r?\n[\s\S]*\nline 450\r?\n$/,
);

const SECOND = `
const host = openLua(dir);
say(refusal(() => openLua(dir)));
const name = 'Відьма 1';
host.setGlobal('EW_NAME', Buffer.from(name));
say(lua(host, 'return #EW_NAME .. EW_NAME') === Buffer.from(name).length + name ? 'alive' : 'broken text');
`;

const MISSING = `
const before = process.cwd();
say(refusal(() => openLua(dir)));
say('moved: ' + String(process.cwd() !== before));
`;

describe('the shared Lua host', () => {
  it(
    'boots both games and refuses every write, every program and ffi',
    async () => {
      for (const [game, target] of [
        ['pob1', '3_0'],
        ['pob2', '0_1'],
      ] as const) {
        const pob = join(VENDOR, game);

        expect(await inChild(pob, WRITES), game).toEqual({
          code: 0,
          lines: [`${target} BUILD`, '12 refused, 11 counted'],
          errors: BOOTED,
        });
        expect(existsSync(join(pob, 'src', 'ew-probe.txt')), game).toBe(false);
      }
    },
    2 * BOOT_MS,
  );

  it(
    'boots a PoB whose path holds spaces, keeps its last 200 printed lines and prints each to stderr',
    async () => {
      const temp = mkdtempSync(join(tmpdir(), 'ew pob host '));
      const link = join(temp, 'Path of Building');
      symlinkSync(join(VENDOR, 'pob2'), link, 'junction');
      try {
        expect(await inChild(link, PRINTS)).toEqual({
          code: 0,
          lines: ['200, line 251, line 450'],
          errors: ALL_PRINTED,
        });
      } finally {
        // The link alone first: nothing under vendor is ever walked.
        unlinkSync(link);
        rmSync(temp, { recursive: true });
      }
    },
    BOOT_MS,
  );

  it(
    'refuses a second host in one process and the first one still answers',
    async () => {
      expect(await inChild(join(VENDOR, 'pob2'), SECOND)).toEqual({
        code: 0,
        lines: ['LuaHostRefusal: this process runs a PoB already: one process holds one', 'alive'],
        errors: '',
      });
    },
    BOOT_MS,
  );

  it(
    'names the missing lua51.dll and loads nothing',
    async () => {
      const nowhere = join(import.meta.dirname, 'no-pob-here');
      const dll = join(nowhere, 'runtime', 'lua51.dll');

      expect(await inChild(nowhere, MISSING)).toEqual({
        code: 0,
        lines: [`LuaHostRefusal: no Path of Building here: ${dll} is missing`, 'moved: false'],
        errors: '',
      });
    },
    BOOT_MS,
  );
});
