// A scripted child for the workers e2e tests (S10 AC5, AC6, AC8, AC9, D-S10P-4), run as `process.execPath scripted-child.ts <mode> ...`.
// Modes: `progress <lines...>` prints each line on stdout. `exit <code>` exits with it. `sleep <ms>` waits, then exits 0.
// `stderr <count> [len]` prints count stderr lines of len characters. `flood` prints one endless stdout line until killed.
// `bytes <hex...>` writes each hex chunk to stdout as raw bytes, a pause between chunks, so the reader sees them apart.
const EXIT_USAGE = 2;
const HEX = /^(?:[0-9a-f]{2})+$/iu;
const CHUNK_PAUSE_MS = 100;
const FLOOD_LEN = 64 * 1024;
const DEFAULT_LEN = 10;

const pause = async (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    // eslint-disable-next-line no-restricted-globals -- the test driver's real timer: a sleeping child and chunk pauses (S10 AC8)
    setTimeout(resolve, ms);
  });

const write = async (stream: NodeJS.WriteStream, data: string | Uint8Array): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    stream.write(data, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });

const progress = async (lines: readonly string[]): Promise<number> => {
  for (const line of lines) {
    await write(process.stdout, `${line}\n`);
  }
  return 0;
};

const bytes = async (chunks: readonly string[]): Promise<number> => {
  if (!chunks.every((hex) => HEX.test(hex))) {
    return usage();
  }
  for (const [i, hex] of chunks.entries()) {
    if (i > 0) {
      await pause(CHUNK_PAUSE_MS);
    }
    await write(process.stdout, Buffer.from(hex, 'hex'));
  }
  return 0;
};

const stderrLines = async (count: number, len: number): Promise<number> => {
  for (let i = 0; i < count; i += 1) {
    await write(process.stderr, `${'e'.repeat(len)}\n`);
  }
  return 0;
};

const flood = async (): Promise<never> => {
  const chunk = 'x'.repeat(FLOOD_LEN);
  for (;;) {
    await write(process.stdout, chunk);
  }
};

const usage = (): number => {
  process.stderr.write('usage: scripted-child.ts progress|bytes|exit|sleep|stderr|flood ...\n');
  return EXIT_USAGE;
};

const run = async (args: readonly string[]): Promise<number> => {
  const [mode, ...rest] = args;
  const first = Number(rest[0]);
  switch (mode) {
    case 'progress':
      return progress(rest);
    case 'bytes':
      return bytes(rest);
    case 'exit':
      return Number.isInteger(first) ? first : EXIT_USAGE;
    case 'sleep':
      if (!Number.isFinite(first) || first < 0) {
        return usage();
      }
      await pause(first);
      return 0;
    case 'stderr':
      return stderrLines(first, rest[1] === undefined ? DEFAULT_LEN : Number(rest[1]));
    case 'flood':
      return flood();
    case undefined:
    default:
      return usage();
  }
};

process.exitCode = await run(process.argv.slice(2));
