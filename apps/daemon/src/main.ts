// The daemon entry (S7, X43): reads the process inputs, runs the composition root, the rebuild command (S9 R26, R28) when argv starts with --rebuild or the cookie import (S27 R19) when it starts with --import-session, to its end, exits with its code.
import { createGlobalHttp, createKoffiDpapi } from '@exile-workbench/trade';
import { fileURLToPath } from 'node:url';
import { createClock } from './adapters/clock.ts';
import { createFsAdapter } from './adapters/fs.ts';
import { runMain } from './compose.ts';
import { MODULES } from './modules.ts';
import { runLiquidityRebuild } from './modules/liquidity/index.ts';
import { findRepoRoot } from './start/data-dir.ts';
import {
  parseImportSessionFlags,
  parseRebuildFlags,
  type FlagsInput,
  type StartError,
} from './start/flags.ts';
import { runImportSession } from './start/import-session.ts';
import { runRebuild } from './start/rebuild.ts';

// The bundle build defines EW_BUILD as the package version and the git commit (R10, tsdown.config.ts).
declare const EW_BUILD: { readonly version: string; readonly revision: string } | undefined;

// A source run (tests, no build) has no define and reports itself as a dev build.
const BUILD = typeof EW_BUILD === 'undefined' ? { version: '0.0.0', revision: 'source' } : EW_BUILD;

// S6 R14: the bundle has game-data's files beside daemon.mjs (tsdown.config.ts), a source run reads the package's own folder.
const GAME_DATA =
  typeof EW_BUILD === 'undefined'
    ? {
        dir: fileURLToPath(new URL('../../../packages/game-data/', import.meta.url)),
        bundleUrl: new URL('../../../packages/game-data/generated/ee2-core.mjs', import.meta.url),
        aptBundleUrl: new URL(
          '../../../packages/game-data/generated/apt/apt-core.mjs',
          import.meta.url,
        ),
      }
    : {
        dir: import.meta.dirname,
        bundleUrl: new URL('./ee2-core.mjs', import.meta.url),
        // S23 R4: APT's core in its own folder, its data/ beside it (EE2 owns the root data/).
        aptBundleUrl: new URL('./apt/apt-core.mjs', import.meta.url),
      };

// S9 R18, R33: the bundle's read-worker entry sits beside daemon.mjs, a source run starts the store's own worker.ts.
const READ_WORKER_URL =
  typeof EW_BUILD === 'undefined'
    ? new URL('../../../packages/store/src/read-worker/worker.ts', import.meta.url)
    : new URL('./read-worker.mjs', import.meta.url);

// S14 R2, R29: the bundle carries the Hub build in hub/ beside daemon.mjs, a source run reads the Hub package's own dist/.
const HUB_DIR =
  typeof EW_BUILD === 'undefined'
    ? fileURLToPath(new URL('../hub/dist/', import.meta.url))
    : fileURLToPath(new URL('./hub/', import.meta.url));

const io = {
  stdout: (text: string) => {
    process.stdout.write(text);
  },
  stderr: (text: string) => {
    process.stderr.write(text);
  },
} as const;

const argv = process.argv.slice(2);
// eslint-disable-next-line no-restricted-properties -- the entry reads %LOCALAPPDATA% once for the default data folder (X11); the flag parse validates it
const localAppData = process.env['LOCALAPPDATA'];

const flagsInput = async (): Promise<FlagsInput> => {
  const fs = createFsAdapter();
  return { argv, localAppData, repoRoot: await findRepoRoot(import.meta.dirname, fs), fs };
};

// S9 R28, S27 R19: a refused command line did not run, exit 2.
const didNotRun = ({ reason, detail }: StartError): 2 => {
  io.stderr(`daemon.${reason}: ${detail}\n`);
  return 2;
};

const rebuild = async (): Promise<number> => {
  const flags = parseRebuildFlags(await flagsInput());
  if (!flags.ok) {
    return didNotRun(flags.error);
  }
  const { mode } = flags.value;
  // S13 R16: the liquidity rebuild is the liquidity module's; verify and repair are S9's.
  return mode === 'liquidity'
    ? runLiquidityRebuild({ ...flags.value, modules: MODULES, clock: createClock(), io })
    : runRebuild({ ...flags.value, mode, modules: MODULES, clock: createClock(), io });
};

const importSession = async (): Promise<number> => {
  const flags = parseImportSessionFlags(await flagsInput());
  return flags.ok
    ? runImportSession({ ...flags.value, dpapi: createKoffiDpapi, io })
    : didNotRun(flags.error);
};

const start = async (): Promise<number> =>
  runMain({
    argv,
    localAppData,
    mainDir: import.meta.dirname,
    modules: MODULES,
    build: BUILD,
    // The root adds S3's own transport from the trade settings.
    trade: { transports: [] },
    http: createGlobalHttp(),
    gameData: GAME_DATA,
    readWorkerUrl: READ_WORKER_URL,
    hubDir: HUB_DIR,
    io,
  });

const commands = { '--rebuild': rebuild, '--import-session': importSession } as const;
const command = Object.entries(commands).find(([flag]) => flag === argv[0])?.[1] ?? start;
const code = await command();
// eslint-disable-next-line no-restricted-properties -- the entry is the one place that exits (TS-MOD-21); runMain and runRebuild closed everything first
process.exit(code);
