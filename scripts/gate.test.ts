// @layer e2e. The real gate over a planted clean repo, and the walks and the routing that decide what its type check reads. A red tree:
// gate-static.test.ts. Every verdict as data: gate-verdicts.test.ts.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  brokenAt,
  cleanRepo,
  dropRepo,
  git,
  legLine,
  linkFolder,
  put,
  readBack,
  runGate,
  writeRepo,
  type Files,
  type Run,
} from '../packages/config/testing/gate-fixture.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import { findTsconfigs, routeTsconfigs, vueTscLeg } from './gate.mjs';
import { workspaces } from './workspaces.mjs';

describe('gate', () => {
  // Only the whole gate shows that its legs run side by side over one tree to a PASS, first thing the calibration, and leave its records.
  it(
    'a clean tree is exit 0 over its own workspaces, a run over its ceiling only warns, the commit is not run again, and a red test added to it is exit 1',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const root = writeRepo({
        ...cleanRepo(),
        ...brokenAt('vendor/apt'),
        ...brokenAt('.build/vendor/apt'),
        '.gitignore': 'node_modules/\n',
        'apps/daemon/package.json': '{ "name": "@fixture/daemon", "private": true }\n',
        'packages/core/package.json': '{ "name": "@fixture/core", "private": true }\n',
        'tools/refusal-count/package.json':
          '{ "name": "@fixture/refusal-count", "private": true }\n',
      });
      const start = async (...flags: readonly string[]): Promise<Run> =>
        runGate(
          ['--root', root, '--calibration-ms', '250', '--full-ceiling-ms', '1', ...flags],
          root,
        );
      try {
        await git(root, ['init', '-q']);
        await git(root, ['add', '-A']);
        await git(root, ['commit', '-q', '-m', 'base']);
        const { code, out } = await start();
        const again = await start();
        // Only a red run after a green one shows that vitest picks by the recorded base and that its leg reaches the exit code.
        const red = 'apps/daemon/src/red.test.ts';
        put(root, red, "// @layer unit.\ntest('red', () => {\n  expect(1).toBe(2);\n});\n");
        const failed = await start();

        expect(out.trimEnd().split('\n').at(-1), out).toBe('gate: PASS');
        expect(code).toBe(0);
        // Before the selection and the static legs share the machine.
        expect(out.split('\n')[0]).toBe('gate: calibration 250 ms');
        expect(out).toContain('budget: calibration 250 ms, ceilings unit 1000 ms, module 5000 ms');
        expect(out).toMatch(/^WARN ceiling \d+$/mu);
        for (const name of ['depcruise', 'duplication-scan', 'tsc', 'eslint', 'vitest']) {
          expect(legLine(out, name), out).toMatch(/^PASS/u);
        }
        expect(out).not.toMatch(/bad\.ts/u);
        expect(out).toContain(
          'gate: affected workspaces: apps/daemon, packages/core, tools/refusal-count\n',
        );
        expect(out).toMatch(/gate: full-green base recorded [\da-f]{40}/u);
        expect(readBack(root, '.git/ew-gate-green')).toMatch(/^[\da-f]{40}\n$/u);
        expect(again.code, again.out).toBe(0);
        expect(again.out).toMatch(/^gate: PASS already at .* UTC on [\da-f]+ base\./u);
        expect(again.out).not.toContain('eslint');
        expect(failed.out.trimEnd().split('\n').at(-1), failed.out).toBe('gate: FAIL');
        expect(failed.code).toBe(1);
        expect(failed.out).toMatch(/\b1 of 2 test files/u);
        expect(failed.out.match(/^FAIL .+(?= \d+$)/gmu)).toEqual(['FAIL vitest']);
        expect(failed.out).toContain(`FAIL ${red} (assertion: red: expected 1 to be 2`);
      } finally {
        dropRepo(root);
      }
    },
  );

  it('a workspace manifest or a tsconfig that is not readable throws, which is exit 2', () => {
    const root = writeRepo({
      'packages/broken/package.json': '{ not json\n',
      'apps/ui/tsconfig.json': '{ "extends": ',
    });
    try {
      expect(() => workspaces(root)).toThrow(/JSON/u);
      expect(() => routeTsconfigs(root, ['apps/ui/tsconfig.json'])).toThrow(
        'apps/ui/tsconfig.json is not readable',
      );
    } finally {
      dropRepo(root);
    }
  });

  // Only a disk shows a file that is there and cannot be read: a folder of its name is one.
  it('a pnpm-workspace.yaml that is there and not readable throws, never the usual folders in its place', () => {
    const root = writeRepo({ 'pnpm-workspace.yaml/x': '' });
    try {
      expect(() => workspaces(root)).toThrow('pnpm-workspace.yaml is not readable');
    } finally {
      dropRepo(root);
    }
  });

  it('the walk skips vendor/, .build/, native/, private/ at the root, packages/game-data/generated/ and WXT .wxt/ and .output/, and finds every other tsconfig', () => {
    const root = writeRepo({
      'apps/browser-ext/.wxt/tsconfig.json': '{}\n',
      'apps/browser-ext/.output/chrome-mv3/tsconfig.json': '{}\n',
      'packages/game-data/generated/apt-tree/renderer/tsconfig.json': '{}\n',
      'packages/game-data/src/tsconfig.json': '{}\n',
      'vendor/x/tsconfig.json': '{}\n',
      '.build/vendor/y/tsconfig.json': '{}\n',
      'private/z/tsconfig.json': '{}\n',
      'native/target/z/tsconfig.json': '{}\n',
      'apps/b/native/tsconfig.json': '{}\n',
      'apps/a/tsconfig.json': '{}\n',
      'apps/b/src/vendor/tsconfig.json': '{}\n',
      'apps/b/.build/tsconfig.json': '{}\n',
      'packages/vendor-sync/tsconfig.json': '{}\n',
      'packages/overlay/src/vendor-x/tsconfig.json': '{}\n',
      'packages/overlay/.build-x/tsconfig.json': '{}\n',
    });
    try {
      expect(new Set(findTsconfigs(root, ''))).toEqual(
        new Set([
          'apps/a/tsconfig.json',
          'apps/b/.build/tsconfig.json',
          'apps/b/native/tsconfig.json',
          'apps/b/src/vendor/tsconfig.json',
          'packages/game-data/src/tsconfig.json',
          'packages/overlay/.build-x/tsconfig.json',
          'packages/overlay/src/vendor-x/tsconfig.json',
          'packages/vendor-sync/tsconfig.json',
        ]),
      );
    } finally {
      dropRepo(root);
    }
  });

  // A tsconfig that extends tsconfig/vue.json goes to vue-tsc, every other one stays on plain tsc.
  const extending = (base: unknown): string =>
    `${JSON.stringify({ extends: base, include: ['*.ts', '*.vue'] })}\n`;

  it('routes a tsconfig to vue-tsc only on an explicit extends of tsconfig/vue.json, each to exactly one leg', () => {
    const root = writeRepo({
      'apps/ui/tsconfig.json': extending('../../packages/config/tsconfig/vue.json'),
      'apps/win/tsconfig.json': extending('..\\..\\packages\\config\\tsconfig\\vue.json'),
      'apps/list/tsconfig.json': extending([
        './local.json',
        '@exile-workbench/config/tsconfig/vue.json',
      ]),
      'apps/foreign/tsconfig.json': extending('@x/config/tsconfig/vue.json'),
      'apps/other/tsconfig.json': extending('../../other/tsconfig/vue.json'),
      'apps/deep/tsconfig.json': extending('../packages/config/tsconfig/vue.json'),
      'apps/node/tsconfig.json': extending('../../packages/config/tsconfig/app.json'),
      'apps/json5/tsconfig.json': extending('../../packages/config/tsconfig/vue.json5'),
      'apps/lookalike/tsconfig.json': extending('../../my-tsconfig/vue.json'),
      'apps/none/tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
      'apps/jsonc/tsconfig.json':
        '{\n  // a comment\n  "extends": "../../packages/config/tsconfig/vue.json",\n  "include": ["*.vue"],\n}\n',
      // An indirect extends: plain tsc would check no .vue file of it and pass.
      'apps/indirect/tsconfig.json': extending('./middle.json'),
      'apps/vue-name/tsconfig.json': '{ "compilerOptions": { "types": ["tsconfig/vue.json"] } }\n',
    });
    try {
      const all = findTsconfigs(root, '');
      const routed = routeTsconfigs(root, all);

      expect(new Set(routed.vue)).toEqual(
        new Set([
          'apps/ui/tsconfig.json',
          'apps/win/tsconfig.json',
          'apps/list/tsconfig.json',
          'apps/jsonc/tsconfig.json',
        ]),
      );
      expect(routed.vueOnTsc).toContain('apps/indirect/tsconfig.json');
      expect(routed.tsc.length + routed.vue.length).toBe(all.length);
      expect(new Set([...routed.tsc, ...routed.vue])).toEqual(new Set(all));
      expect(routed.tsc.filter((c) => routed.vue.includes(c))).toEqual([]);
    } finally {
      dropRepo(root);
    }
  });

  const overlayModules = fileURLToPath(new URL('../apps/overlay/node_modules', import.meta.url));
  const vueBase = fileURLToPath(new URL('../packages/config/tsconfig/vue.json', import.meta.url));
  const parentWith = (child: string): string =>
    `<script setup lang="ts">\nimport Child from './Child.vue';\n</script>\n\n<template>\n  <Child ${child} />\n</template>\n`;
  const vueApp = (): Files => ({
    'apps/ui/tsconfig.json': `${JSON.stringify({ extends: vueBase, compilerOptions: { noEmit: true, allowImportingTsExtensions: true }, include: ['src/**/*.ts', 'src/**/*.vue'] })}\n`,
    'apps/ui/src/Child.vue':
      '<script setup lang="ts">\ndefineProps<{ n: number }>();\n</script>\n\n<template>\n  <div>{{ n }}</div>\n</template>\n',
    'apps/ui/src/Parent.vue': parentWith(`:n="'x'"`),
    'apps/ui/src/Good.vue': parentWith(':n="1"'),
  });
  // The fixture app links the overlay's installed packages by their real paths, as pnpm does: a pnpm link
  // is relative, so a junction to the overlay's node_modules folder would not resolve from a temp folder.
  const linked = ['vue-tsc', 'vue', '@types/node'];
  const withModules = (files: Files): string => {
    const root = writeRepo(files);
    for (const name of linked) {
      linkFolder(root, `apps/ui/node_modules/${name}`, join(overlayModules, name));
    }
    return root;
  };
  const drop = (root: string): void => {
    dropRepo(
      root,
      linked.map((name) => `apps/ui/node_modules/${name}`),
    );
  };

  // Only the real vue-tsc shows that this leg reads a template's props at all.
  it(
    'the vue-tsc leg fails a wrong prop type in a .vue file and passes the right one beside it',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const app = withModules(vueApp());
      try {
        const { status, detail } = await vueTscLeg(app, ['apps/ui/tsconfig.json']);

        expect(status, detail.join('\n')).toBe('FAIL');
        expect(detail.join('\n')).toMatch(/Parent\.vue/u);
        expect(detail.join('\n')).not.toMatch(/Good\.vue/u);
      } finally {
        drop(app);
      }
    },
  );

  it('the vue-tsc leg is did-not-run when vue-tsc cannot be resolved, and SKIP with a line when no tsconfig extends vue.json', async () => {
    const root = writeRepo(vueApp());
    try {
      const missing = await vueTscLeg(root, ['apps/ui/tsconfig.json']);
      const none = await vueTscLeg(root, []);

      expect(missing.status).toBe('DID-NOT-RUN');
      expect(missing.detail.join('\n')).toMatch(/vue-tsc/u);
      expect(none.status).toBe('SKIP');
      expect(none.detail).toEqual(['no tsconfig extends tsconfig/vue.json']);
    } finally {
      dropRepo(root);
    }
  });
});
