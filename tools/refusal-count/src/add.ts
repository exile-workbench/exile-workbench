// S19 R15 --add: one check's text copied into the refusal corpus byte for byte, then its SOURCE.md row in Task 1's SOURCE_ROW format.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { NO_REASON, type RefusedCheck } from './group.ts';

/** The four disk calls --add makes, met by `node:fs/promises`. */
export type CorpusFs = {
  readonly writeFile: (path: string, data: Uint8Array, opts: { flag: 'wx' }) => Promise<void>;
  readonly appendFile: (path: string, data: string) => Promise<void>;
  readonly readFile: (path: string, encoding: 'utf8') => Promise<string>;
  readonly unlink: (path: string) => Promise<void>;
};

type AddOutcome =
  { readonly ok: true; readonly file: string } | { readonly ok: false; readonly reason: string };

const codeOf = (e: unknown): unknown =>
  typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined;

// SOURCE_ROW's error cell is backticked and reads `\x` as an escape: a backtick, a line break or a
// final backslash cannot be written into it.
const unwritable = (reason: string): boolean =>
  reason.includes('`') || /[\r\n]/.test(reason) || reason.endsWith('\\');

/** Removes the text --add wrote and answers `error` to rethrow; a failed removal rides along, `error` first. A text never created is no failure. */
const rollback = async (fs: CorpusFs, textPath: string, error: unknown): Promise<unknown> => {
  try {
    await fs.unlink(textPath);
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') {
      return new AggregateError([error, e], `--add could not remove ${textPath}`, {
        cause: error,
      });
    }
  }
  return error;
};

export const addToCorpus = async (
  check: RefusedCheck,
  opts: { readonly corpus: string; readonly fs: CorpusFs },
): Promise<AddOutcome> => {
  const reason = check.refusal ?? NO_REASON;
  if (unwritable(reason)) {
    return { ok: false, reason: `row ${String(check.id)}: its reason cannot be a SOURCE.md cell` };
  }
  const sourcePath = join(opts.corpus, 'SOURCE.md');
  let sourceMd: string;
  try {
    sourceMd = await opts.fs.readFile(sourcePath, 'utf8');
  } catch (e) {
    if (codeOf(e) === 'ENOENT') {
      return { ok: false, reason: `no corpus at ${opts.corpus}: ${sourcePath} is absent` };
    }
    throw e;
  }
  const file = `price-checks-${String(check.id)}.txt`;
  const textPath = join(opts.corpus, file);
  const bytes = Buffer.from(check.itemText, 'utf8');
  // The text first, exclusively: an existing file is left alone, and a failed write or append removes the text again.
  try {
    await opts.fs.writeFile(textPath, bytes, { flag: 'wx' });
  } catch (e) {
    if (codeOf(e) === 'EEXIST') {
      return { ok: false, reason: `${textPath} already exists, left unchanged` };
    }
    throw await rollback(opts.fs, textPath, e);
  }
  const sha = createHash('sha256').update(bytes).digest('hex');
  const cells = [
    `\`${file}\``,
    '`price_checks`',
    String(check.id),
    String(check.ts),
    `\`${reason.replaceAll('|', '\\|')}\``,
    `\`${sha}\``,
  ];
  const lead = sourceMd === '' || sourceMd.endsWith('\n') ? '' : '\n';
  try {
    await opts.fs.appendFile(sourcePath, `${lead}| ${cells.join(' | ')} |\n`);
  } catch (e) {
    throw await rollback(opts.fs, textPath, e);
  }
  return { ok: true, file };
};
