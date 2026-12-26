// @layer module. S11 R3, AC4, AC29: dependency-cruiser with the real depcruise.cjs keeps pg behind the export tool's PG port, and the tool's import graph holds no network module.
import { beforeAll, describe, expect, it } from 'vitest';
import { cruise, repoRoot, tree, type Cruise } from './cruise.ts';

const TOOL = 'tools/export-pg/';
const PG = /(^|\/)node_modules\/(pg|pg-[a-z-]+|pgpass)\/|^pg$/u;
const NETWORK =
  /^(node:)?(net|http|https)$|(^|\/)node_modules\/undici\/|@exile-workbench\/trade|^packages\/trade\//u;

/** Every module the entry reaches through the cruised edges, the entry included. */
const reachable = (result: Cruise, entry: string): readonly string[] => {
  const edges = new Map(result.modules.map((m) => [m.source, m.resolved]));
  const seen = new Set([entry]);
  const queue = [entry];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const to of edges.get(next) ?? []) {
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return [...seen];
};

describe('export-pg boundaries', () => {
  // One cruise of the whole repo for both tests: each ran its own, and the cruise is all of their time.
  let repo: Cruise;
  beforeAll(async () => {
    repo = await cruise(repoRoot());
  }, 60_000);

  it(
    'pg-outside-export-pg: an import of pg outside tools/export-pg/src/pg fails pg-only-in-export-pg, and the tool import graph holds no node:http, node:https, undici or @exile-workbench/trade',
    { timeout: 60_000 },
    async () => {
      const planted = await cruise(tree('pg-outside-export-pg'));
      expect(planted.exitCode).not.toBe(0);
      // The planted import is also unresolvable there (pnpm keeps pg under tools/export-pg): that rule fires beside it.
      expect(planted.violations.filter((v) => v.rule === 'pg-only-in-export-pg')).toEqual([
        expect.objectContaining({ from: 'packages/store/src/x.ts' }),
      ]);

      expect(repo.violations.filter((v) => v.rule === 'pg-only-in-export-pg')).toEqual([]);
      const graph = reachable(repo, `${TOOL}src/main.ts`);
      expect(graph).toContain(`${TOOL}src/pg/client.ts`);
      expect(graph.filter((path) => NETWORK.test(path))).toEqual([]);
    },
  );

  it('tools/export-pg: only src/pg/client.ts imports pg, no file imports node:net, node:http, node:https or undici, and every test file reaches PostgreSQL only through test/fake-pg.ts or an injected PgClientFactory', () => {
    const tool = repo.modules.filter((m) => m.source.startsWith(TOOL));
    expect(tool.length).toBeGreaterThan(10);
    expect(tool.filter((m) => m.resolved.some((to) => PG.test(to))).map((m) => m.source)).toEqual([
      `${TOOL}src/pg/client.ts`,
    ]);
    expect(
      tool.filter((m) => m.resolved.some((to) => NETWORK.test(to))).map((m) => m.source),
    ).toEqual([]);
    // A test file reaches PG through the fake or a factory it is handed: none imports the driver or the adapter's factory module by itself.
    const tests = tool.filter((m) => m.source.endsWith('.test.ts'));
    expect(tests.length).toBeGreaterThan(5);
    expect(tests.filter((m) => m.resolved.some((to) => PG.test(to)))).toEqual([]);
  });
});
