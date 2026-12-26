// The daily full run's record in the git folder every worktree shares (ADR-0008). A finished run's verdict
// and its red files stay until the next finished run; an attempt that was started, refused or killed is kept beside it and is
// never a verdict; the red files of the runs that did not finish add up beside them. The greens of the checks before an install lie beside
// it, a key each (before-install.mjs). Exports recordPaths, writeJson, parseFinished, secondTryLines, parseRed, readRecord, describeRecord, readGreen, keepGreen, pcFilesKey.
import { join } from 'node:path';
import { parseJsonText } from '../../packages/contracts/src/json.ts';
import { fieldsOf, isStrings } from '../build-inputs.mjs';
import { REAL_DISK } from '../cargo-legs.mjs';

/** `first`: the first line of what the file failed with before it ran again. @typedef {{ readonly file: string, readonly first: string }} SecondTry */
/** `staysOnPc`: the files the run left to the PC, `secondTry`: those red in its main pass that ran again, alone. @typedef {{ readonly commit: string, readonly startedAt: string, readonly endedAt: string, readonly verdict: 'green' | 'red', readonly redFiles: readonly string[], readonly redLegs: readonly string[], readonly staysOnPc?: readonly string[], readonly secondTry?: readonly SecondTry[] }} Finished */
/** @typedef {{ readonly at: string, readonly commit: string, readonly state: string }} Attempt */
/** What runs that did not finish found red since the last finished one. @typedef {{ readonly commit: string, readonly at: string, readonly redFiles: readonly string[] }} KnownRed */
/** `red`: every file known red. @typedef {{ readonly finished: Finished | undefined, readonly attempt: Attempt | undefined, readonly known: KnownRed | undefined, readonly red: readonly string[], readonly problem: string | undefined }} FullRecord */

const STALE_MS = 48 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** @param {string} commonDir */
export const recordPaths = (commonDir) => ({
  finished: join(commonDir, 'ew-full-run.json'),
  attempt: join(commonDir, 'ew-full-run-attempt.json'),
  red: join(commonDir, 'ew-full-run-red.json'),
  log: join(commonDir, 'ew-full-run.log'),
  times: join(commonDir, 'ew-full-run-times.json'),
  green: join(commonDir, 'ew-green-checks.json'),
});

/** A write cut short leaves a text that does not parse, and that is no verdict. @param {string} path @param {Finished | Attempt | KnownRed} value */
export const writeJson = (path, value) => {
  REAL_DISK.write(path, `${JSON.stringify(value, null, 1)}\n`);
};

/** @param {string} text */
const fieldsIn = (text) => {
  const json = parseJsonText(text);
  return fieldsOf(json.ok ? json.value : undefined);
};

/** The entries that are whole; none in a record from before there were any. @param {unknown} value @returns {readonly SecondTry[]} */
const secondTriesIn = (value) =>
  (Array.isArray(value) ? value : []).flatMap((entry) => {
    const fields = fieldsOf(entry);
    const [file, first] = [fields.get('file'), fields.get('first')];
    return typeof file === 'string' && typeof first === 'string' ? [{ file, first }] : [];
  });

/** A line for each file that ran twice, in a green run too: one that keeps coming back is to be seen. @param {Pick<Finished, 'redFiles' | 'secondTry'>} finished @returns {readonly string[]} @public */
export const secondTryLines = ({ redFiles, secondTry = [] }) =>
  secondTry.map(
    ({ file, first }) =>
      `SECOND TRY ${file}: ${redFiles.includes(file) ? 'RED AGAIN' : 'passed alone'}, at first ${first}`,
  );

/** @param {string} text @returns {Finished | undefined} @public */
export const parseFinished = (text) => {
  const fields = fieldsIn(text);
  const [commit, startedAt, endedAt, verdict, redFiles, redLegs] = [
    'commit',
    'startedAt',
    'endedAt',
    'verdict',
    'redFiles',
    'redLegs',
  ].map((name) => fields.get(name));
  const staysOnPc = fields.get('staysOnPc');
  const secondTry = secondTriesIn(fields.get('secondTry'));
  return typeof commit === 'string' &&
    typeof startedAt === 'string' &&
    typeof endedAt === 'string' &&
    Number.isFinite(Date.parse(endedAt)) &&
    (verdict === 'green' || verdict === 'red') &&
    isStrings(redFiles) &&
    isStrings(redLegs)
    ? {
        commit,
        startedAt,
        endedAt,
        verdict,
        redFiles,
        redLegs,
        ...(isStrings(staysOnPc) ? { staysOnPc } : {}),
        ...(secondTry.length === 0 ? {} : { secondTry }),
      }
    : undefined;
};

/** @param {string} text @returns {Attempt | undefined} */
const parseAttempt = (text) => {
  const fields = fieldsIn(text);
  const [at, commit, state] = ['at', 'commit', 'state'].map((name) => fields.get(name));
  return typeof at === 'string' && typeof commit === 'string' && typeof state === 'string'
    ? { at, commit, state }
    : undefined;
};

/** @param {string} text @returns {KnownRed | undefined} @public */
export const parseRed = (text) => {
  const fields = fieldsIn(text);
  const [at, commit, redFiles] = ['at', 'commit', 'redFiles'].map((name) => fields.get(name));
  return typeof at === 'string' && typeof commit === 'string' && isStrings(redFiles)
    ? { at, commit, redFiles }
    : undefined;
};

/** @param {string} commonDir @returns {FullRecord} */
export const readRecord = (commonDir) => {
  const paths = recordPaths(commonDir);
  const attempt = parseAttempt(REAL_DISK.read(paths.attempt) ?? '');
  const known = parseRed(REAL_DISK.read(paths.red) ?? '');
  const text = REAL_DISK.read(paths.finished);
  const finished = text === undefined ? undefined : parseFinished(text);
  const red = [...new Set([...(finished?.redFiles ?? []), ...(known?.redFiles ?? [])])];
  if (finished !== undefined) {
    return { finished, attempt, known, red, problem: undefined };
  }
  const problem = REAL_DISK.exists(paths.finished)
    ? `${paths.finished} is not readable`
    : 'no full run has finished yet';
  return { finished, attempt, known, red, problem };
};

/** `at`: a UTC instant. @typedef {{ readonly key: string, readonly at: string }} Green */
// The checks of the last few branches; an older one is run again.
const GREENS_KEPT = 50;

/** @param {string} commonDir @returns {readonly Green[]} */
const greensIn = (commonDir) => {
  const json = parseJsonText(REAL_DISK.read(recordPaths(commonDir).green) ?? '');
  return (json.ok && Array.isArray(json.value) ? json.value : []).flatMap((entry) => {
    const fields = fieldsOf(entry);
    const [key, at] = [fields.get('key'), fields.get('at')];
    return typeof key === 'string' && typeof at === 'string' ? [{ key, at }] : [];
  });
};

/** What a pass of the desktop's files stands for: these files on this commit. @param {string} commit @param {readonly string[]} files @public */
export const pcFilesKey = (commit, files) => JSON.stringify(['pc-files', commit, ...files]);

/** When the check that `key` stands for passed. @param {string} commonDir @param {string} key */
export const readGreen = (commonDir, key) =>
  greensIn(commonDir).find((green) => green.key === key)?.at;

/** Two checks that end at once keep one of the two: the other is run again. @param {string} commonDir @param {string} key @param {string} at */
export const keepGreen = (commonDir, key, at) => {
  const others = greensIn(commonDir).filter((green) => green.key !== key);
  const greens = [{ key, at }, ...others].slice(0, GREENS_KEPT);
  REAL_DISK.write(recordPaths(commonDir).green, `${JSON.stringify(greens, null, 1)}\n`);
};

/** `now` and the record's time are UTC instants. @param {FullRecord} record @param {number} now @returns {readonly string[]} */
export const describeRecord = ({ finished, attempt, known, problem }, now) => {
  const found =
    known === undefined || known.redFiles.length === 0
      ? []
      : [
          `landing: !!! a full run that did not finish (${known.at} UTC, on ${known.commit.slice(0, 9)}) found RED: ${known.redFiles.join(', ')}`,
        ];
  const tried =
    attempt !== undefined &&
    (finished === undefined || Date.parse(attempt.at) > Date.parse(finished.endedAt))
      ? [`landing: the full run tried at ${attempt.at} (UTC): ${attempt.state}`]
      : [];
  const since = [...found, ...tried];
  if (finished === undefined) {
    return [
      `landing: !!! NO FULL RUN: ${problem ?? 'no record'}. Nothing outside this selection is known to pass`,
      ...since,
    ];
  }
  const age = now - Date.parse(finished.endedAt);
  const hours = `${String(Math.floor(age / HOUR_MS))} h old`;
  const line = `the last full run is ${finished.verdict}, ${hours}, on ${finished.commit.slice(0, 9)}`;
  const reds = [...finished.redFiles, ...finished.redLegs.map((leg) => `the ${leg} leg`)];
  const loud = [
    ...(finished.verdict === 'red' ? [`RED: ${reds.join(', ')}`] : []),
    ...(age > STALE_MS ? ['OLDER THAN TWO DAYS'] : []),
    ...(age < 0 ? ['ITS TIME IS IN THE FUTURE'] : []),
  ];
  const onPc = finished.staysOnPc ?? [];
  return [
    loud.length === 0 ? `landing: ${line}` : `landing: !!! ${line}. ${loud.join('. ')}`,
    ...secondTryLines(finished).map((said) => `landing: !!! ${said}`),
    ...(onPc.length === 0
      ? []
      : [
          `landing: !!! ${String(onPc.length)} test files of it need a desktop: ${onPc.join(', ')}. Before the install run them on one`,
        ]),
    ...since,
  ];
};
