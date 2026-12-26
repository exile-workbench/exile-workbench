// @layer module. S2 AC53: an import of S3's bare transport factory outside the composition root fails the lint naming the file.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { restrictedSyntax } from '../eslint/selectors.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

// Every no-restricted-syntax block the real config spreads, matched per file by ESLint itself (syntax only).
const lint = (code: string, repoRelPath: string) =>
  new Linter({ configType: 'flat', cwd: repoRoot })
    .verify(
      code,
      [...restrictedSyntax, { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }],
      { filename: join(repoRoot, repoRelPath) },
    )
    .map((m) => ({ file: repoRelPath, line: m.line, rule: m.ruleId, message: m.message }));

const BARE = /A second transport sends past the bank/;

// Planted code is inline: each case is one or two lines, a fixture file per case would hide the line it tests.
const PLANTED = {
  byName: "import { createOwnTransport } from '@exile-workbench/trade';\n",
  aliased: "import { createOwnTransport as make } from '@exile-workbench/trade';\n",
  byPath: "import { other } from '../../packages/trade/src/http/own.ts';\n",
  dynamic: "const own = await import('../http/own.ts');\n",
  reExported: "export { createOwnTransport } from './http/own.ts';\n",
  member:
    "import * as trade from '@exile-workbench/trade';\nexport const make = trade.createOwnTransport;\n",
  destructured:
    "import * as trade from '@exile-workbench/trade';\nexport const { createOwnTransport } = trade;\n",
  destructuredDynamic:
    "export const { createOwnTransport: make } = await import('@exile-workbench/trade');\n",
  // S8: the poe.ninja transport is bare too.
  ninjaByName: "import { createNinjaTransport } from '@exile-workbench/trade';\n",
  ninjaByPath: "import { NINJA_TIMEOUT_MS } from '../../packages/trade/src/http/ninja.ts';\n",
  ninjaMember:
    "import * as trade from '@exile-workbench/trade';\nexport const make = trade.createNinjaTransport;\n",
  // S35 R3: the OAuth transport of PoE2 characters is bare too; its requests live apart and stay importable.
  oauthByName: "import { createOAuthTransport } from '@exile-workbench/trade';\n",
  oauthByPath: "import { OAUTH_HOST } from '../../packages/trade/src/http/oauth-transport.ts';\n",
  // S43 R22: the transport to a build site is bare too.
  buildSiteByName: "import { createBuildSiteTransport } from '@exile-workbench/trade';\n",
  buildSiteByPath:
    "import { BUILD_SITE_TIMEOUT_MS } from '../../packages/trade/src/http/build-site.ts';\n",
  // Review W2: a string-keyed read and a filter on the name reach the factory without its identifier.
  computedMember:
    "import * as trade from '@exile-workbench/trade';\nexport const make = trade['createOAuthTransport'];\n",
  nameFilter:
    "import * as trade from '@exile-workbench/trade';\nexport const all = Object.entries(trade).filter(([n]) => n === 'createOwnTransport');\n",
} as const;

describe('bare transport', () => {
  it.each(Object.entries(PLANTED))(
    'a planted import of the bare transport factory outside the composition root fails the lint naming the file (%s)',
    (_kind, code) => {
      const path = 'apps/daemon/src/modules/bank/planted.ts';
      const found = lint(code, path).filter((f) => BARE.test(f.message));

      expect(found.length).toBeGreaterThan(0);
      expect(found.every((f) => f.file === path && f.rule === 'no-restricted-syntax')).toBe(true);
    },
  );

  it.each([
    'packages/trade/src/bank/planted.ts',
    'apps/daemon/src/modules/bank/planted.test.ts',
    'apps/daemon/src/main.ts',
    'apps/daemon/src/modules/bank/index.ts',
  ])('the same import is refused in %s', (path) => {
    expect(lint(PLANTED.byName, path).some((f) => BARE.test(f.message))).toBe(true);
  });

  it.each([
    ['apps/daemon/src/compose.ts', PLANTED.byName],
    ['apps/daemon/src/compose.ts', PLANTED.ninjaByName],
    ['apps/daemon/src/compose.ts', PLANTED.ninjaMember],
    ['apps/daemon/src/compose-trade.ts', PLANTED.oauthByName],
    ['apps/daemon/src/compose-trade.ts', PLANTED.buildSiteByName],
    ['packages/trade/src/http/oauth-transport.test.ts', PLANTED.oauthByPath],
    [
      'packages/trade/src/agent/characters/poe2.ts',
      "import { poe2CharacterRequest } from '../../http/oauth-requests.ts';\n",
    ],
    ['packages/trade/src/http/ninja.test.ts', PLANTED.ninjaByPath],
    ['packages/trade/src/index.ts', PLANTED.reExported],
    // The barrel test reads each export by name to prove the barrel's surface.
    ['packages/trade/src/index.test.ts', PLANTED.member],
    ['packages/trade/src/index.test.ts', PLANTED.computedMember],
    ['packages/trade/src/http/own.test.ts', PLANTED.byPath],
  ])('%s may name the bare transport', (path, code) => {
    expect(lint(code, path).filter((f) => BARE.test(f.message))).toEqual([]);
  });
});
