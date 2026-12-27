// Which tsconfig projects a change can break beyond its own files, for `pnpm t` (ADR-0008): those of every package that depends on
// a changed one, by the manifests and by the import graph (an import by path names no dependency). Exports dependentsOf.
import { runAllTrigger } from '../../packages/config/testing/budget-reporter.ts';
import { affectedWorkspaces } from '../workspaces.mjs';
import { isTest, reach } from './read-graph.mjs';
import { PLANTED } from './repo.mjs';

/** @typedef {import('../workspaces.mjs').Workspace} Workspace */
/** `all`: every package. `configs`: every tsconfig.json. @typedef {{ readonly all: readonly Workspace[], readonly configs: readonly string[], readonly graph: import('./read-graph.mjs').ReadGraph }} Tree */
/** `untyped`: the changed packages and dependents no tsconfig.json belongs to. @typedef {{ readonly configs: readonly string[], readonly untyped: readonly string[], readonly line: string }} Dependents */

const MEMBER = /^(?:apps|packages|tools)\//u;

/** Nobody imports a test or prose. A testkit, a fixture, a manifest and a snapshot count. @param {string} file */
const isSeenOutside = (file) => !isTest(file) && !file.startsWith(PLANTED) && !file.endsWith('.md');

/** The package a file is in, the innermost: the Hub's lies below the daemon's. @param {readonly Workspace[]} all @param {string} file */
const ownerOf = (all, file) =>
  all
    .filter((w) => file.startsWith(`${w.dir}/`))
    .toSorted((a, b) => b.dir.length - a.dir.length)[0];

/** Why the whole tree is checked, undefined when the graph can tell. @param {readonly Workspace[]} all @param {readonly string[]} seen */
const wideReason = (all, seen) => {
  const root = seen.find((f) => runAllTrigger(f) !== undefined);
  if (root !== undefined) {
    return `${root} is everyone's`;
  }
  const lost = seen.find((f) => MEMBER.test(f) && ownerOf(all, f) === undefined);
  return lost === undefined ? undefined : `${lost} is in no package`;
};

/** @param {Tree} tree @param {readonly string[]} touched what changed, deleted files too @returns {Dependents} */
export const dependentsOf = ({ all, configs, graph }, touched) => {
  const seen = touched.filter(isSeenOutside);
  const why = wideReason(all, seen);
  if (why !== undefined) {
    const line = `touched: types of all ${String(configs.length)} tsconfig.json files checked: ${why}`;
    return { configs, untyped: [], line };
  }
  const reached = [...reach(graph, seen, (_next, _file, isRead) => !isRead).keys()];
  const users = new Set([
    // What uses the package of an importer is reached through it; a test hands nothing on.
    ...affectedWorkspaces(all, {
      full: false,
      touched: [...seen, ...reached.filter((f) => !isTest(f))],
    }),
    ...reached.flatMap((f) => ownerOf(all, f) ?? []),
  ]);
  const changed = new Set(seen.map((f) => ownerOf(all, f)));
  const others = all.filter((w) => users.has(w) && !changed.has(w));
  const names = others.length === 0 ? 'none' : others.map((w) => w.dir).join(', ');
  const owners = configs.map((config) => ({ config, owner: ownerOf(all, config) }));
  return {
    // The root's own program, the scripts and the test kit, is in no package: it goes with every change somebody may import.
    configs: owners
      .filter(({ owner }) => (owner === undefined ? seen.length > 0 : users.has(owner)))
      .map(({ config }) => config),
    untyped: [...users].filter((w) => !owners.some(({ owner }) => owner === w)).map((w) => w.dir),
    line: `touched: types of ${String(others.length)} dependents checked: ${names}`,
  };
};
