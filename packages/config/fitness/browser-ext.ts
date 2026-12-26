// S32 R18, R20: the extension's test sources launch only headless Playwright Chromium the R19 way and never run WXT's dev server, wxt.config.ts keeps webExt disabled, and every fixture of the extension names its provenance and holds no cookie or account name. Rules over { path, text } files, and the tree read they run on.
import { everyFile, lineOf, linesWith, type Finding, type TreeFile } from './local-modules.ts';

const EXT = 'apps/browser-ext';
const TEST_DIR = `${EXT}/test`;
const FIXTURES_DIR = `${TEST_DIR}/fixtures/`;
const PACKAGE = `${EXT}/package.json`;
const WXT_CONFIG = `${EXT}/wxt.config.ts`;
const SCRIPTS_DIR = 'scripts';
const SKIPPED = ['node_modules', '.output', '.wxt'] as const;
// A planted case is stored as `<name>.<ext>.txt` so no linter or tool reads it: the rules judge the name under it.
const PLANTED = /(?<name>\.(?:ts|mjs|js|json|html|md))\.txt$/u;

export const RULES = {
  headed: 'headless: false (a window opens)',
  noChannel: "a launch without channel: 'chromium'",
  launch: 'launch( instead of launchPersistentContext(',
  slowMo: 'slowMo',
  devtools: 'devtools: true',
  wxtDev: 'wxt runs without build, zip or prepare (the dev server opens a browser)',
  webExt: 'wxt.config.ts without webExt: { disabled: true }',
  provenance: 'a fixture without a provenance line (a source and a date on one line)',
  session: 'a fixture holds a POESESSID',
  cookie: 'a fixture holds a Set-Cookie value',
  account: 'a fixture holds an account name (name#1234)',
} as const;

const LINE_RULES = [
  { rule: RULES.headed, pattern: /\bheadless\s*:\s*false\b/gu },
  { rule: RULES.slowMo, pattern: /\bslowMo\b/gu },
  { rule: RULES.devtools, pattern: /\bdevtools\s*:\s*true\b/gu },
  // `chromium.launch(`, `launchServer(`; `launchPersistentContext(` and a helper like `launchExtension(` are other names.
  { rule: RULES.launch, pattern: /(?<![\w$])launch(?:Server)?\s*\(/gu },
] as const;

const ANY_LAUNCH = /(?<![\w$])launch(?:Server|PersistentContext)?\s*\(/gu;
const CHANNEL = /\bchannel\s*:\s*['"`]chromium['"`]/u;

// The wxt binary as a word: not `wxt/...`, `wxt.config`, `.wxt`, `@wxt-dev` or `WxtVitest`.
const WXT = /(?<![\w@.$-])wxt(?:\.(?:cmd|mjs|js|exe))?(?![\w./\\-])/gu;
const IMPORTED = /(?:\bfrom|\bimport\s*\(|\brequire\s*\()\s*['"`]$/u;
// What follows the binary: a shell word, or the next string of an argument array (`'wxt', ['build']`).
const NEXT_ARG = /^['"`]?\s*(?:,\s*)?(?:\[\s*)?['"`]?(?<word>[a-z][\w-]*)?/u;
// After a path (`.bin/wxt`, `wxt/bin/wxt.mjs'`) only a shell form `... wxt dev` runs it.
const NEXT_SHELL_WORD = /^\s+(?<word>[a-z][\w-]*)/u;
const WXT_ALLOWED = ['build', 'zip', 'prepare'] as const;

const WEB_EXT_DISABLED = /\bwebExt\s*:\s*\{[^}]*\bdisabled\s*:\s*true\b/u;

// A source (a URL, `hand-written`, or a repo path) and a date (DD.MM.YYYY or YYYY-MM-DD) on one line.
const SOURCE = /https?:\/\/|hand[- ]written|\b(?:apps|packages)\/[\w-]/iu;
const DATE = /\b\d{2}\.\d{2}\.\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/u;
const FIXTURE_RULES = [
  { rule: RULES.session, pattern: /POESESSID/giu },
  { rule: RULES.cookie, pattern: /set-cookie['"`]?\s*[:=,]\s*['"`]?[^\s'"`,;]/giu },
  { rule: RULES.account, pattern: /[\p{L}\p{N}_]#\d{4}(?!\d)/gu },
] as const;

const inScope = (path: string): boolean =>
  path === PACKAGE ||
  path === WXT_CONFIG ||
  ((path.startsWith(`${TEST_DIR}/`) || path.startsWith(`${SCRIPTS_DIR}/`)) &&
    !path.split('/').some((part) => SKIPPED.some((skipped) => skipped === part)));

/**
 * `apps/browser-ext/test/**`, `scripts/**`, the extension's package.json and wxt.config.ts, read by local-modules' one
 * walk over apps/ and scripts/ (of a binary file only the path).
 */
export const extensionFiles = (root: string): readonly TreeFile[] =>
  everyFile(root, ['apps', SCRIPTS_DIR])
    .map((file) => ({ path: file.path.replace(PLANTED, '$<name>'), text: file.text }))
    .filter((file) => inScope(file.path));

// The text of a call's arguments from its `(` to the matching `)`; an unbalanced call takes the rest of the text.
const callArgs = (text: string, open: number): string => {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    const char = text[at];
    depth += char === '(' ? 1 : 0;
    depth -= char === ')' ? 1 : 0;
    if (depth === 0) {
      return text.slice(open, at + 1);
    }
  }
  return text.slice(open);
};

const noChannel = (file: TreeFile): readonly Finding[] =>
  [...file.text.matchAll(ANY_LAUNCH)]
    .filter((m) => !CHANNEL.test(callArgs(file.text, m.index + m[0].length - 1)))
    .map((m) => ({
      rule: RULES.noChannel,
      at: `${file.path}:${String(lineOf(file.text, m.index))}`,
    }));

/** The subcommand each run of the wxt binary in `text` names that is not build, zip or prepare (`''` = none, WXT's dev). */
const badWxtRuns = (text: string): readonly { readonly index: number; readonly word: string }[] =>
  [...text.matchAll(WXT)].flatMap((m) => {
    const before = text.slice(0, m.index);
    if (IMPORTED.test(before)) {
      return [];
    }
    const after = text.slice(m.index + m[0].length);
    const afterPath = /[/\\]$/u.test(before);
    const next = (afterPath ? NEXT_SHELL_WORD : NEXT_ARG).exec(after);
    if (afterPath && next === null) {
      return [];
    }
    const word = next?.groups?.['word'] ?? '';
    return WXT_ALLOWED.some((allowed) => allowed === word) ? [] : [{ index: m.index, word }];
  });

// package.json's `scripts` block and its `"name": "command"` members; a scripts value holds no `}`.
const SCRIPTS = /"scripts"\s*:\s*\{(?<body>[^}]*)\}/u;
const SCRIPT = /"(?<name>[^"]+)"\s*:\s*"(?<command>(?:[^"\\]|\\.)*)"/gu;

const scriptFindings = (file: TreeFile): readonly Finding[] =>
  [...(SCRIPTS.exec(file.text)?.groups?.['body'] ?? '').matchAll(SCRIPT)]
    .filter((m) => badWxtRuns(m.groups?.['command'] ?? '').length > 0)
    .map((m) => ({ rule: RULES.wxtDev, at: `${file.path}#${m.groups?.['name'] ?? ''}` }));

const sourceFindings = (file: TreeFile): readonly Finding[] => [
  ...LINE_RULES.flatMap(({ rule, pattern }) => linesWith(file, rule, pattern)),
  ...noChannel(file),
  ...badWxtRuns(file.text).map(({ index }) => ({
    rule: RULES.wxtDev,
    at: `${file.path}:${String(lineOf(file.text, index))}`,
  })),
];

const hasProvenance = (text: string): boolean =>
  text.split('\n').some((line) => SOURCE.test(line) && DATE.test(line));

const fixtureFindings = (file: TreeFile): readonly Finding[] => [
  ...(hasProvenance(file.text) ? [] : [{ rule: RULES.provenance, at: file.path }]),
  ...FIXTURE_RULES.flatMap(({ rule, pattern }) => linesWith(file, rule, pattern)),
];

/** R20's source rules and R18's fixture rules over the files `extensionFiles` read; a tree without wxt.config.ts fails too. */
export const browserExtFindings = (files: readonly TreeFile[]): readonly Finding[] => [
  ...(files.some((f) => f.path === WXT_CONFIG) ? [] : [{ rule: RULES.webExt, at: WXT_CONFIG }]),
  ...files.flatMap((file): readonly Finding[] => {
    if (file.path === PACKAGE) {
      return scriptFindings(file);
    }
    if (file.path === WXT_CONFIG) {
      return WEB_EXT_DISABLED.test(file.text) ? [] : [{ rule: RULES.webExt, at: file.path }];
    }
    return [
      ...sourceFindings(file),
      ...(file.path.startsWith(FIXTURES_DIR) ? fixtureFindings(file) : []),
    ];
  }),
];
