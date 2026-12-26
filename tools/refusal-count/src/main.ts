// S19 R15 refusal-count: the composition root. Opens the store read-only (S9 R35), prints refused price_checks grouped, or --add copies one check into the corpus.
// eslint-disable-next-line no-restricted-imports -- the CLI's one disk edge: it writes the corpus file and its SOURCE row
import { appendFile, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CheckTextAnswerSchema,
  RefusedChecksAnswerSchema,
  openReadOnly,
  type HeavyReadError,
  type Reads,
  type StoreClocks,
  type StoreLogger,
} from '@exile-workbench/store';
import { addToCorpus, type CorpusFs } from './add.ts';
import { formatLine, groupRefused } from './group.ts';

export type MainDeps = CorpusFs & {
  readonly openReadOnly: typeof openReadOnly;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
};

type ExitCode = 0 | 1 | 2;

const LIMIT = 10_000;
const REFUSED = 'price.refused-checks';
const CHECK_TEXT = 'price.check-text';
const USAGE = 'usage: refusal-count --data-dir <path> [--add <rowId>] [--corpus <dir>]\n';

const cliClocks = (): StoreClocks => ({
  // eslint-disable-next-line no-restricted-properties -- the CLI's one clock for openReadOnly (S9 R35)
  nowMs: () => Date.now(),
  // eslint-disable-next-line no-restricted-properties -- the CLI's one clock for openReadOnly (S9 R35)
  monoMs: () => performance.now(),
  // openReadOnly runs no writer and no paced read, so it never takes the hop.
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: (fn, ms) => {
    // eslint-disable-next-line no-restricted-globals -- the CLI's one clock for openReadOnly (S9 R35)
    const t = setTimeout(fn, ms);
    return () => {
      clearTimeout(t);
    };
  },
});

const jsonLogger = (write: (text: string) => void): StoreLogger => {
  const line =
    (level: string) =>
    (obj: object, msg: string): void => {
      write(`${JSON.stringify({ level, msg, ...obj })}\n`);
    };
  return { info: line('info'), warn: line('warn'), error: line('error') };
};

type Args = { readonly dataDir: string; readonly add: number | null; readonly corpus: string };

const defaultCorpus = (): string =>
  resolve(import.meta.dirname, '../../../packages/game-data/test/fixtures/poe2/refusals');

const optionsOf = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    options: {
      'data-dir': { type: 'string' },
      add: { type: 'string' },
      corpus: { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  }).values;

type Parsed =
  { readonly ok: true; readonly args: Args } | { readonly ok: false; readonly message: string };

const refused = (message: string): Parsed => ({ ok: false, message });

const parse = (argv: readonly string[]): Parsed => {
  let values: ReturnType<typeof optionsOf>;
  try {
    values = optionsOf(argv);
  } catch (e) {
    return refused(e instanceof Error ? e.message : String(e));
  }
  const dataDir = values['data-dir'];
  if (dataDir === undefined) {
    return refused('--data-dir <path> is required');
  }
  const add = values.add;
  if (add !== undefined && !/^[1-9]\d*$/.test(add)) {
    return refused(`--add takes a row id (a positive integer), not ${add}`);
  }
  return {
    ok: true,
    args: {
      dataDir,
      add: add === undefined ? null : Number(add),
      corpus: values.corpus ?? defaultCorpus(),
    },
  };
};

const readFailed = (name: string, error: HeavyReadError): string =>
  `${name} failed: ${error.code}: ${error.detail}\n`;

const countRefused = async (reads: Reads, deps: MainDeps): Promise<ExitCode> => {
  const answer = await reads.run(REFUSED, { limit: LIMIT }, {});
  if (!answer.ok) {
    deps.stderr(readFailed(REFUSED, answer.error));
    return 2;
  }
  const rows = RefusedChecksAnswerSchema.safeParse(answer.value);
  if (!rows.success) {
    deps.stderr(`${REFUSED} answered a shape its schema refuses: ${rows.error.message}\n`);
    return 2;
  }
  for (const line of groupRefused(rows.data)) {
    deps.stdout(`${formatLine(line)}\n`);
  }
  if (rows.data.length === LIMIT) {
    deps.stdout(`limit reached: the ${String(LIMIT)} newest refused rows were counted\n`);
  }
  return 0;
};

const addRow = async (
  reads: Reads,
  opts: { readonly id: number; readonly corpus: string; readonly deps: MainDeps },
): Promise<ExitCode> => {
  const answer = await reads.run(CHECK_TEXT, { id: opts.id }, {});
  if (!answer.ok) {
    opts.deps.stderr(readFailed(CHECK_TEXT, answer.error));
    return 2;
  }
  const check = CheckTextAnswerSchema.safeParse(answer.value);
  if (!check.success) {
    opts.deps.stderr(`${CHECK_TEXT} answered a shape its schema refuses: ${check.error.message}\n`);
    return 2;
  }
  if (check.data === null) {
    opts.deps.stderr(`no price_checks row ${String(opts.id)}\n`);
    return 1;
  }
  if (check.data.kind !== 'refused') {
    opts.deps.stderr(
      `not-refused: price_checks row ${String(opts.id)} is a ${check.data.kind} check, not a refusal, nothing written\n`,
    );
    return 1;
  }
  const added = await addToCorpus(check.data, { corpus: opts.corpus, fs: opts.deps });
  if (!added.ok) {
    opts.deps.stderr(`${added.reason}\n`);
    return 1;
  }
  opts.deps.stdout(`added ${join(opts.corpus, added.file)} and its SOURCE.md row\n`);
  return 0;
};

/** 0 read (and added), 1 a bad argument, an unknown --add id, a check that is no refusal or a refused corpus write, 2 the store did not open or a read failed. */
export const main = async (argv: readonly string[], deps: MainDeps): Promise<ExitCode> => {
  const parsed = parse(argv);
  if (!parsed.ok) {
    deps.stderr(`${parsed.message}\n${USAGE}`);
    return 1;
  }
  const args = parsed.args;
  const opened = deps.openReadOnly({
    dataDir: args.dataDir,
    game: 'poe2',
    clocks: cliClocks(),
    logger: jsonLogger(deps.stderr),
  });
  if (!opened.ok) {
    const path = join(args.dataDir, 'state-poe2.db');
    deps.stderr(`cannot open ${path}: ${opened.error.code}: ${opened.error.detail}\n`);
    return 2;
  }
  const store = opened.value;
  try {
    return args.add === null
      ? await countRefused(store.reads, deps)
      : await addRow(store.reads, { id: args.add, corpus: args.corpus, deps });
  } finally {
    store.close();
  }
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    openReadOnly,
    writeFile,
    appendFile,
    readFile,
    unlink,
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
  });
}
