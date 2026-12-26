// pob-corpus: `write` measures the corpus builds on PoB itself and writes `expected/`, `check` measures again and compares (the corpus spec C6).
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseJson } from '@exile-workbench/contracts';
import { corpusBuilds, type CorpusBuild } from './builds.ts';
import {
  ExpectedSchema,
  MeasuredSchema,
  differences,
  toFileText,
  type Expected,
} from './measurement.ts';

type ExitCode = 0 | 1 | 2;
type Outcome = { readonly code: ExitCode; readonly line: string };

const USAGE = 'usage: pob-corpus write|check [build id ...]\n';
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;
const MEASURE_LIMIT_MS = 300_000;
const SHOWN = 8;

const run = async (file: string, args: readonly string[]): Promise<string> => {
  const limits = { maxBuffer: MAX_ANSWER_BYTES, timeout: MEASURE_LIMIT_MS, windowsHide: true };
  return (await promisify(execFile)(file, [...args], limits)).stdout;
};

const expectedPath = (id: string): string => join(import.meta.dirname, '../expected', `${id}.json`);

const measured = async (build: CorpusBuild): Promise<Expected> => {
  const vendor = join(import.meta.dirname, '../../../vendor', build.vendor);
  const commit = await run('git', ['-C', vendor, 'rev-parse', 'HEAD']);
  const answer = await run(process.execPath, [join(import.meta.dirname, 'measure.ts'), build.id]);
  const parsed = parseJson(answer, MeasuredSchema, 'Measured');
  if (!parsed.ok) {
    throw new Error(`the measurement has another shape: ${JSON.stringify(parsed.error)}`);
  }
  return { pobCommit: commit.trim(), ...parsed.value };
};

const write = async (build: CorpusBuild): Promise<Outcome> => {
  const now = await measured(build);
  await writeFile(expectedPath(build.id), toFileText(now), 'utf8');
  const outputs = Object.keys(now.outputs).length;
  const cases = now.cases.length;
  return { code: 0, line: `${build.id}: ${String(outputs)} outputs, ${String(cases)} cases` };
};

const check = async (build: CorpusBuild): Promise<Outcome> => {
  const text = await readFile(expectedPath(build.id), 'utf8');
  const file = parseJson(text, ExpectedSchema, 'Expected');
  if (!file.ok) {
    return { code: 2, line: `${build.id}: the expected file has another shape` };
  }
  const now = await measured(build);
  if (file.value.pobCommit !== now.pobCommit) {
    const pins = `expected on PoB ${file.value.pobCommit}, this checkout is ${now.pobCommit}`;
    return { code: 2, line: `${build.id}: did not run: ${pins}` };
  }
  const found = differences(file.value, now);
  return found.length === 0
    ? { code: 0, line: `${build.id}: equal` }
    : {
        code: 1,
        line: [`${build.id}: ${String(found.length)} differ`, ...found.slice(0, SHOWN)].join(
          '\n  ',
        ),
      };
};

const didNotRun =
  (build: CorpusBuild) =>
  (error: unknown): Outcome => {
    const reason = error instanceof Error ? error.message : String(error);
    return { code: 2, line: `${build.id}: did not run: ${reason}` };
  };
/** 0 written or equal, 1 a difference, 2 did not run (no PoB, another PoB commit, a build that did not load). */
const main = async ([name, ...ids]: readonly string[]): Promise<ExitCode> => {
  const command = new Map([
    ['write', write],
    ['check', check],
  ]).get(name ?? '');
  const all = corpusBuilds();
  const unknown = ids.filter((id) => !all.some((b) => b.id === id));
  if (command === undefined || unknown.length > 0) {
    process.stderr.write(USAGE);
    return 2;
  }
  let code: ExitCode = 0;
  // One at a time: a PoB process holds about 400 MB.
  for (const build of ids.length === 0 ? all : all.filter((b) => ids.includes(b.id))) {
    const outcome = await command(build).catch(didNotRun(build));
    process.stdout.write(`${outcome.line}\n`);
    code = outcome.code > code ? outcome.code : code;
  }
  return code;
};

process.exitCode = await main(process.argv.slice(2));
