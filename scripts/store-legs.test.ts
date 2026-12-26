// @layer module. S5 R4, R5: the store's gate legs, the migration lint's three exits over planted and real folders, the one kysely-codegen leg, and the gate reading a leg's exit only beside its own summary line.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { storeLegStatus } from './gate.mjs';
import { migrationLint, STORE_LEGS } from './store-legs.mjs';

const lintFolder = (name: string): string =>
  fileURLToPath(new URL(`../packages/store/testing/fixtures/lint/${name}/`, import.meta.url));

const legNamed = (name: string) => {
  const found = STORE_LEGS.find((l) => l.leg === name);
  if (found === undefined) {
    throw new Error(`no store leg ${name}`);
  }
  return found;
};

const ran = (code: number | null, stdout: string) => ({
  code,
  signal: null,
  error: undefined,
  stdout,
  stderr: '',
});

describe('store legs', () => {
  it("a lint-dirty migration folder is exit 1, an unreadable folder is exit 2, a clean tree is exit 0, and the gate's one kysely-codegen leg runs gen-store-types.ts --verify", async () => {
    const dirty = await migrationLint([{ module: 'planted', dir: lintFolder('drop') }]);
    const unreadable = await migrationLint([{ module: 'planted', dir: lintFolder('absent') }]);
    const clean = await migrationLint(undefined);

    expect(dirty.exitCode).toBe(1);
    expect(dirty.detail).toEqual([expect.stringMatching(/^drop: .*0001-drop\.sql$/u)]);
    expect(unreadable.exitCode).toBe(2);
    expect(clean).toEqual({ exitCode: 0, detail: [] });
    expect(STORE_LEGS.map((l) => l.leg)).toEqual(['kysely-codegen', 'migration-lint']);
    expect(legNamed('kysely-codegen')).toEqual(
      expect.objectContaining({
        script: 'apps/daemon/scripts/gen-store-types.ts',
        args: ['--verify'],
      }),
    );
  });

  it('the gate reads 0 as PASS, 1 as FAIL and 2 as DID-NOT-RUN, and an exit with no matching summary line as DID-NOT-RUN', () => {
    const lint = legNamed('migration-lint');
    const line = (code: number) => `store-legs: migration-lint exit ${String(code)}\n`;

    expect(storeLegStatus(lint, ran(0, line(0)))).toBe('PASS');
    expect(storeLegStatus(lint, ran(1, `drop: x.sql\n${line(1)}`))).toBe('FAIL');
    expect(storeLegStatus(lint, ran(2, line(2)))).toBe('DID-NOT-RUN');
    // node's own exit 1 on a throw at import: no summary line, so it never reads as a finding.
    expect(storeLegStatus(lint, ran(1, 'Error: Cannot find module\n'))).toBe('DID-NOT-RUN');
    expect(storeLegStatus(lint, ran(0, line(1)))).toBe('DID-NOT-RUN');
    expect(storeLegStatus(lint, ran(null, line(0)))).toBe('DID-NOT-RUN');
  });
});
