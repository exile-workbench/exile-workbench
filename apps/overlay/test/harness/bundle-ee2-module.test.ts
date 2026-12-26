// @layer module. The bundles of the patch tests: a stub of a package reaches our own modules outside the tree too, on whatever drive they lie; a stub of a relative path stays in the tree.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bundleFrom } from './bundle-ee2-module.ts';

it('a module beside the tree gets the stub of electron and keeps its own ./part', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ew-bundle-'));
  try {
    const [tree, own] = [join(root, 'tree'), join(root, 'own')];
    mkdirSync(tree);
    mkdirSync(own);
    const stub = join(tree, 'stub.cjs');
    writeFileSync(stub, "module.exports = { is: 'the stub' };");
    writeFileSync(join(tree, 'entry.ts'), "import './part';\nexport * from '../own/ours';\n");
    writeFileSync(join(own, 'part.ts'), "export const is = 'our part';\n");
    writeFileSync(
      join(own, 'ours.ts'),
      "import electron from 'electron';\nimport { is } from './part';\nexport const seen = [electron.is, is];\n",
    );

    const loaded = await bundleFrom(tree, 'entry.ts', { electron: stub, './part': stub });

    expect(loaded['seen']).toEqual(['the stub', 'our part']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
