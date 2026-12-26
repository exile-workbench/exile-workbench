// @layer module. S3 R24, AC24: fetch, node:https and undici live only in packages/trade/src/http, the GGG host only in the own transport, and the transport module is reached only through the trade barrel.
// S17 R27: apps/overlay/src/main/ee2-prices is no HTTP folder.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import config from '../eslint/index.js';
import { readFixture } from '../testing/index.ts';
import { cruise, tree } from './cruise.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES = 'packages/config/fitness/fixtures/http-boundary/lint';
const OWN = 'packages/trade/src/http/own.ts';

// The four rules R24 names, each block of the real config kept with its files and ignores. The rules are
// syntax-only, so the untyped parser does: no plugin, no type program.
const BOUNDARY_RULES = [
  'no-restricted-globals',
  'no-restricted-properties',
  'no-restricted-imports',
  'no-restricted-syntax',
] as const;

type Block = {
  readonly files?: Linter.Config['files'];
  readonly ignores?: Linter.Config['ignores'];
  readonly rules?: Linter.Config['rules'];
};

const boundaryConfig = (): Linter.Config[] => {
  const blocks: readonly Block[] = config;
  const kept = blocks.flatMap((block): Linter.Config[] => {
    const where = {
      ...(block.files === undefined ? {} : { files: block.files }),
      ...(block.ignores === undefined ? {} : { ignores: block.ignores }),
    };
    if (block.rules === undefined) {
      // A global ignores block (only `ignores`) applies to every file; any other rule-less block is dropped.
      return block.files === undefined && block.ignores !== undefined ? [where] : [];
    }
    const rules = Object.fromEntries(
      Object.entries(block.rules).filter(([name]) => BOUNDARY_RULES.some((rule) => rule === name)),
    );
    return Object.keys(rules).length === 0 ? [] : [{ ...where, rules }];
  });
  return [...kept, { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }];
};

type Finding = { readonly rule: string | null; readonly message: string };

const lint = (code: string, repoRelPath: string): readonly Finding[] =>
  new Linter({ configType: 'flat', cwd: repoRoot })
    .verify(code, boundaryConfig(), { filename: join(repoRoot, repoRelPath) })
    .filter((m) => m.ruleId !== null && BOUNDARY_RULES.some((name) => name === m.ruleId))
    .map((m) => ({ rule: m.ruleId, message: m.message }));

const fixture = (name: string): string => readFixture(`${FIXTURES}/${name}.ts.txt`);

const NETWORK = ['fetch-global', 'global-this-fetch', 'node-https', 'undici'] as const;
const OUTSIDE = [
  'apps/daemon/src/modules/trade/planted.ts',
  'packages/trade/src/client/planted.ts',
] as const;
const GGG = /GGG host is reached only through the trade transport/;

describe('http boundary', () => {
  // S6: the overlay main and build lift only the fs and child_process bans, so network code there stays refused.
  it.each(['apps/overlay/src/main/x.ts', 'apps/overlay/build/x.ts'])(
    'a node:http import and a fetch call in %s fail ESLint',
    (path) => {
      const nodeHttp = "import { request } from 'node:http';\n\nexport const send = request;\n";

      expect(lint(nodeHttp, path).map((f) => f.rule)).toContain('no-restricted-imports');
      expect(lint(fixture('fetch-global'), path).map((f) => f.rule)).toContain(
        'no-restricted-globals',
      );
    },
  );

  // eslint-disable-next-line no-restricted-syntax -- the plan's test name (AC24) names the host the rule is about
  it('a fixture calling fetch or globalThis.fetch or importing node:https or undici outside packages/trade/src/http fails ESLint, a non-transport file inside it naming pathofexile.com fails, a module outside packages/trade importing the transport fails dependency-cruiser, and the transport file and the named overlay paths pass', async () => {
    for (const name of NETWORK) {
      for (const path of OUTSIDE) {
        expect(lint(fixture(name), path).length, `${name} in ${path}`).toBeGreaterThan(0);
      }
      expect(lint(fixture(name), 'packages/trade/src/http/planted.ts'), name).toEqual([]);
    }

    const host = lint(fixture('ggg-host'), 'packages/trade/src/http/ninja.ts');
    expect(host.some((f) => f.rule === 'no-restricted-syntax' && GGG.test(f.message))).toBe(true);
    // own.ts itself is linted by the gate's eslint run; here its host line and every network call pass at its path.
    expect(lint(fixture('own-host'), OWN)).toEqual([]);
    for (const name of NETWORK) {
      expect(lint(fixture(name), OWN), `${name} in ${OWN}`).toEqual([]);
    }

    const planted = await cruise(tree('http-boundary/tree'));
    expect(planted.exitCode).not.toBe(0);
    expect(
      planted.violations.filter((v) => v.rule === 'own-transport-only-through-barrel'),
    ).toEqual([
      {
        rule: 'own-transport-only-through-barrel',
        from: 'apps/daemon/src/rogue.ts',
        to: 'packages/trade/src/http/own.ts',
      },
      {
        rule: 'own-transport-only-through-barrel',
        from: 'packages/trade/src/client/rogue.ts',
        to: 'packages/trade/src/http/own.ts',
      },
    ]);
    expect(planted.violations.map((v) => v.from)).not.toContain('packages/trade/src/index.ts');

    // R24 names the overlay paths (X34) that may call fetch, the exclusion lives in eslint/index.js. S17 R27 took ee2-prices out.
    for (const path of [
      'apps/overlay/src/main/daemon-client/client.ts',
      'apps/overlay/src/poe2-panel/poe2-adapter.ts',
    ]) {
      expect(lint(fixture('fetch-global'), path), path).toEqual([]);
    }
  });

  // Tests reach the servers they start on loopback through one helper, so the exemption names that file and no test file.
  it('the test-support loopback helper may call fetch and a test file beside it may not', () => {
    expect(lint(fixture('fetch-global'), 'packages/config/testing/loopback.ts')).toEqual([]);
    for (const path of [
      'packages/config/testing/planted.ts',
      'apps/daemon/test/planted.e2e.test.ts',
      'apps/daemon/src/planted.test.ts',
    ]) {
      expect(lint(fixture('fetch-global'), path), path).toContainEqual(
        expect.objectContaining({ rule: 'no-restricted-globals' }),
      );
    }
  });

  // loopbackFetch is an unrestricted fetch, so only test code may import the testing helpers.
  it('a production module importing packages/config/testing fails dependency-cruiser and a test file importing it passes', async () => {
    const planted = await cruise(tree('http-boundary/tree'));

    expect(
      planted.violations.filter((v) => v.rule === 'testing-helpers-not-in-production'),
    ).toEqual([
      {
        rule: 'testing-helpers-not-in-production',
        from: 'apps/daemon/src/modules/status/probe.ts',
        to: 'packages/config/testing/loopback.ts',
      },
    ]);
  });

  // S17 R27: the overlay's EE2 reads reach the daemon through its client, so a fetch in ee2-prices is refused.
  it('apps/overlay/src/main/ee2-prices is no HTTP folder and a planted fetch there fails the rule', () => {
    for (const name of NETWORK) {
      const path = 'apps/overlay/src/main/ee2-prices/planted.ts';
      expect(lint(fixture(name), path).length, ` in `).toBeGreaterThan(0);
    }
    expect(
      lint(fixture('fetch-global'), 'apps/overlay/src/main/ee2-prices/ee2-reads.ts'),
    ).toContainEqual(expect.objectContaining({ rule: 'no-restricted-globals' }));
  });
});
