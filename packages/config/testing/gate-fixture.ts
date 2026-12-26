// The planted repo the gate's own tests run scripts/gate.mjs over (scripts/gate.test.ts, gate-static.test.ts) and what they run it with.
// GATE_JSCPD_FILES are the files its duplication-scan leg (TS-SHAPE-24) needs; cleanRepo
// plants them, so a new leg config is added here once. Test code only.
// eslint-disable-next-line no-restricted-imports -- the gate's tests write their fixture repo into a temp folder, outside the repo's fixtures/
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked, type TrackedSpawnOptions } from './index.ts';

/** `.jscpd.json` over the planted repo's `apps/`, at the repo's own minTokens. */
const GATE_JSCPD_FILES: Readonly<Record<string, string>> = Object.freeze({
  '.jscpd.json':
    '{ "path": ["apps"], "format": ["typescript"], "minTokens": 50, "reporters": ["console"] }\n',
});

export type Files = Readonly<Record<string, string>>;
export type Run = { readonly code: number | null; readonly out: string };

// A repo the size of one module: every leg has a real config to run, and plain-JS syntax so the fixture's ESLint needs no parser.
export const cleanRepo = (): Files => {
  const depcruiseConfig = fileURLToPath(new URL('../depcruise.cjs', import.meta.url));
  const reporterUrl = new URL('./budget-reporter.ts', import.meta.url).href;
  return {
    'package.json': '{ "name": "gate-fixture", "private": true, "type": "module" }\n',
    '.prettierrc.json': '{ "singleQuote": true }\n',
    '.prettierignore': '*.json\n*.js\n*.cjs\nvitest.config.ts\n',
    'tsconfig.json':
      '{ "compilerOptions": { "noEmit": true, "strict": true, "module": "nodenext", "target": "es2024", "allowImportingTsExtensions": true, "types": [] }, "include": ["apps/**/*.ts"], "exclude": ["**/*.test.ts"] }\n',
    'eslint.config.js':
      "export default [{ files: ['**/*.ts'], rules: { 'no-debugger': 'error' } }];\n",
    // The repo's own rules; the fixture's two config files, which reach into this repo by absolute path, are left out of the cruise.
    'packages/config/depcruise.cjs': `const base = require(${JSON.stringify(depcruiseConfig)});\nmodule.exports = { ...base, options: { ...base.options, exclude: { path: '^(packages/config/|vitest\\\\.config\\\\.ts$)' } } };\n`,
    'packages/config/knip.json':
      '{ "entry": ["apps/daemon/src/main.ts", "**/*.test.ts"], "project": ["apps/**/*.ts"], "ignore": ["vitest.config.ts"] }\n',
    ...GATE_JSCPD_FILES,
    'vitest.config.ts': `import { createBudgetReporter } from ${JSON.stringify(reporterUrl)};\nexport default { test: { globals: true, include: ['apps/**/*.test.ts'], reporters: ['default', createBudgetReporter()] } };\n`,
    'apps/daemon/src/main.ts':
      "import { modules } from './modules.ts';\n\nexport const started = modules.length;\n",
    'apps/daemon/src/modules.ts':
      "import { a } from './modules/a/index.ts';\n\nexport const modules = [a];\n",
    'apps/daemon/src/modules/a/index.ts': "export const a = 'a';\n",
    'apps/daemon/src/main.test.ts':
      "// @layer unit.\nimport { started } from './main.ts';\n\ntest('starts', () => {\n  expect(started).toBeGreaterThan(0);\n});\n",
  };
};

export const plants = (): Readonly<Record<string, Files>> => ({
  clean: {},
  lintError: { 'apps/daemon/src/modules/a/index.ts': "export const a = 'a';\ndebugger;\n" },
  crashedLeg: { 'eslint.config.js': "throw new Error('planted config crash');\n" },
  pastIndex: {
    'apps/daemon/src/modules.ts':
      "import { a } from './modules/a/index.ts';\nimport { b } from './modules/b/index.ts';\n\nexport const modules = [a, b];\n",
    'apps/daemon/src/modules/a/index.ts':
      "import { inner } from '../b/inner.ts';\n\nexport const a = inner;\n",
    'apps/daemon/src/modules/b/index.ts': "export const b = 'b';\n",
    'apps/daemon/src/modules/b/inner.ts': "export const inner = 'inner';\n",
  },
});

// Vendored submodules and the overlay build's patched copies type-check only with their own dependencies.
const strictConfig =
  '{ "compilerOptions": { "noEmit": true, "strict": true, "types": [] }, "include": ["*.ts"] }\n';
/** A folder with a tsconfig and a file it cannot pass. */
export const brokenAt = (dir: string): Files => ({
  [`${dir}/tsconfig.json`]: strictConfig,
  [`${dir}/bad.ts`]: 'export const n = Math.max(1, 2).foo;\n',
});

export const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

export const readBack = (root: string, path: string): string =>
  readFileSync(join(root, path), 'utf8');

export const writeRepo = (files: Files): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ew-gate-')));
  for (const [path, text] of Object.entries(files)) {
    put(root, path, text);
  }
  return root;
};

/** Removes a planted repo, `links` (its junctions) first: what they point at stays. */
export const dropRepo = (root: string, links: readonly string[] = []): void => {
  for (const link of links) {
    unlinkSync(join(root, link));
  }
  rmSync(root, { recursive: true, force: true });
};

/** A junction at `link` in the planted repo to the real folder of `target`. */
export const linkFolder = (root: string, link: string, target: string): void => {
  mkdirSync(dirname(join(root, link)), { recursive: true });
  symlinkSync(realpathSync(target), join(root, link), 'junction');
};

/** `where`: the child's folder, or that and its environment. */
export const runChild = async (
  cmd: string,
  args: readonly string[],
  where: string | Pick<TrackedSpawnOptions, 'cwd' | 'env'>,
): Promise<Run> => {
  const child = spawnTracked(cmd, args, {
    ...(typeof where === 'string' ? { cwd: where } : where),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks: Buffer[] = [];
  child.stdout?.on('data', (c: Buffer) => chunks.push(c));
  child.stderr?.on('data', (c: Buffer) => chunks.push(c));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, out: Buffer.concat(chunks).toString('utf8') };
};

/** A commit of a planted history: the files it writes and the numbers of its parents in the list, the one before it when none is given. */
export type Planted = { readonly files: Files; readonly parents?: readonly number[] };

const importLines = ({ files, parents }: Planted, at: number): string => {
  const [first, ...others] = parents ?? (at === 0 ? [] : [at - 1]);
  const data = (text: string): string => `data ${String(Buffer.byteLength(text))}\n${text}\n`;
  return [
    `commit refs/planted/${String(at)}\nmark :${String(at + 1)}\ncommitter gate <gate> 1766620800 +0000\n`,
    data(`commit ${String(at)}`),
    ...(first === undefined ? [] : [`from :${String(first + 1)}\n`]),
    ...others.map((parent) => `merge :${String(parent + 1)}\n`),
    ...Object.entries(files).map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`),
  ].join('');
};

/**
 * Makes `root` a repo holding `commits` in one git process, however many they are, and answers their ids. `main` and `HEAD`
 * name one of them each: a HEAD that is not main's is detached. The files on disk are the caller's, and so is the index (`git reset`).
 */
export const plantHistory = async (
  root: string,
  commits: readonly Planted[],
  at: { readonly main: number; readonly head: number } = {
    main: commits.length - 1,
    head: commits.length - 1,
  },
): Promise<readonly string[]> => {
  put(root, '.git/HEAD', 'ref: refs/heads/main\n');
  put(root, '.git/config', '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
  mkdirSync(join(root, '.git/objects'), { recursive: true });
  mkdirSync(join(root, '.git/refs'), { recursive: true });
  const child = spawnTracked('git', ['fast-import', '--quiet', '--export-marks=.git/planted'], {
    cwd: root,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  child.stdin?.end(commits.map(importLines).join(''));
  const code = await ended;
  if (code !== 0) {
    throw new Error(`git fast-import exit ${String(code)}`);
  }
  const ids = new Map(
    readBack(root, '.git/planted')
      .trim()
      .split('\n')
      .map((line) => {
        const [mark = '', id = ''] = line.split(' ');
        return [Number(mark.slice(1)) - 1, id] as const;
      }),
  );
  const idOf = (n: number): string => ids.get(n) ?? '';
  put(root, '.git/refs/heads/main', `${idOf(at.main)}\n`);
  if (at.head !== at.main) {
    put(root, '.git/HEAD', `${idOf(at.head)}\n`);
  }
  return commits.map((_, n) => idOf(n));
};

/** scripts/gate.mjs with `args`, started in `cwd`. */
export const runGate = async (args: readonly string[], cwd: string): Promise<Run> => {
  const gate = fileURLToPath(new URL('../../../scripts/gate.mjs', import.meta.url));
  return runChild(process.execPath, [gate, '--before-install', ...args], cwd);
};

export const git = async (root: string, args: readonly string[]): Promise<string> => {
  const r = await runChild('git', ['-c', 'user.name=gate', '-c', 'user.email=gate', ...args], root);
  if (r.code !== 0) {
    throw new Error(`git ${args.join(' ')} exit ${String(r.code)}: ${r.out}`);
  }
  return r.out.trim();
};

export const legLine = (out: string, leg: string): string | undefined =>
  out.split('\n').find((l) => new RegExp(`^(PASS|FAIL|SKIP|DID-NOT-RUN) ${leg} \\d+`, 'u').test(l));
