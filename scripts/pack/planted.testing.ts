// Temporary folders for the pack's tests: plantedFolders() gives a function that writes a small tree and returns its root; every tree is removed after its test.
import type { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';

export const plantedFolders = (): ((
  files: Readonly<Record<string, string | Buffer>>,
) => string) => {
  const folders: string[] = [];
  afterEach(() => {
    for (const dir of folders.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return (files) => {
    const root = mkdtempSync(join(tmpdir(), 'ew-pack-test-'));
    folders.push(root);
    for (const [path, bytes] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), bytes);
    }
    return root;
  };
};
