// Test kit of bundle.e2e.test.ts: the daemon build's own hooks, read from its config with no build, what a built bundle loads at run time, and git in this repo. Test code only. Exports buildPrepares, bundleImports, git.
import { spawnTracked } from '@exile-workbench/config/testing';
import daemonBuild from '../tsdown.config.ts';
import { kept } from './spawned-daemon.ts';

type BuildStep = (context: { readonly options: { readonly outDir: string } }) => unknown;

// tsdown's type wants the handle of its watch mode in every context; the config reads none.
const NO_WATCH = {
  restart: async () => Promise.reject(new Error('the test starts no watch')),
  close: async () => Promise.resolve(),
} as const;

/** The build's steps before tsdown empties the folder, as the config registers them. */
export const buildPrepares = async (): Promise<readonly BuildStep[]> => {
  const config: object = await daemonBuild({}, { ci: false, watch: NO_WATCH });
  const register: unknown = Reflect.get(config, 'hooks');
  if (typeof register !== 'function') {
    throw new TypeError('the daemon build registers no hooks');
  }
  const steps: BuildStep[] = [];
  const hook = (name: string, step: BuildStep): void => {
    if (name === 'build:prepare') {
      steps.push(step);
    }
  };
  Reflect.apply(register, undefined, [{ hook }]);
  return steps;
};

/** What git prints in this repo, thrown when it fails. */
export const git = async (args: readonly string[]): Promise<string> => {
  const run = kept(
    spawnTracked('git', ['-C', import.meta.dirname, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      // Tests run side by side: the child check after one of them would end the git of another.
      life: 'driver',
    }),
  );
  const code = await run.exited;
  if (code !== 0) {
    throw new Error(`git ${args.join(' ')} exited ${String(code)}: ${run.err.join('')}`);
  }
  return run.out.join('');
};

// What the bundle loads at run time: its top-level imports and the require() rolldown emits for bundled CommonJS.
const IMPORTS = /^import\b[^;\n]*?["']([^"']+)["'];?$|__require\(\s*["']([^"']+)["']/gmu;

// The bundle's entries (S9 E16: a second entry may emit shared chunks); a chunk is a relative ./*.mjs import.
const ENTRIES = ['daemon.mjs', 'read-worker.mjs', 'pob-engine.mjs'] as const;
const CHUNK = /^\.\/[\w.-]+\.mjs$/u;

/** Every name the entries and their chunks load at run time, and each file's text; a missing chunk throws. */
export const bundleImports = async (
  readText: (file: string) => Promise<string>,
): Promise<{ readonly reached: string[]; readonly texts: string[] }> => {
  const seen = new Set<string>();
  const queue: string[] = [...ENTRIES];
  const reached: string[] = [];
  const texts: string[] = [];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    // One file at a time: the queue grows with each file's chunks.
    const text = await readText(file);
    texts.push(text);
    for (const match of text.matchAll(IMPORTS)) {
      const name = match[1] ?? match[2] ?? '';
      if (CHUNK.test(name)) {
        queue.push(name.slice(2));
      } else {
        reached.push(name);
      }
    }
  }
  return { reached, texts };
};
