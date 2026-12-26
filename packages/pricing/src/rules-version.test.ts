// @layer unit. The pricing rules version guard (S12a R28, AC29): the golden files' digest matches the manifest while the version stands.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  checkRulesVersion,
  PRICING_RULES_VERSION,
  rulesDigest,
  rulesVersionOf,
} from './rules-version.ts';

const MANIFEST = 'packages/pricing/test/fixtures/rules-version.json';
const PACKAGE = 'packages/pricing/';

const ManifestSchema = z.strictObject({
  version: z.int().positive(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.array(z.string()).min(1),
});

const manifest = (): z.infer<typeof ManifestSchema> => {
  const parsed = parseJson(readFixture(MANIFEST), ManifestSchema, MANIFEST);
  if (!parsed.ok) {
    throw new Error(`${MANIFEST} does not parse`);
  }
  return parsed.value;
};

const filesOf = (
  paths: readonly string[],
  edit: (path: string, text: string) => string = (_path, text) => text,
): { path: string; bytes: Uint8Array }[] =>
  paths.map((path) => ({
    path,
    bytes: Buffer.from(edit(path, readFixture(`${PACKAGE}${path}`)), 'utf8'),
  }));

describe('pricing rules version', () => {
  it("rulesVersionOf answers PoE2's manifest version and PoE1's own, moved by the learned liquidity (S30 R3)", () => {
    expect([rulesVersionOf('poe2'), rulesVersionOf('poe1')]).toEqual([manifest().version, 2]);
    expect(rulesVersionOf('poe2')).toBe(PRICING_RULES_VERSION);
  });

  it('the digest over the listed files equals rules-version.json, one changed byte of summarise.json with the version unchanged fails naming the old and new digest, and a version unequal to PRICING_RULES_VERSION fails', () => {
    const m = manifest();
    expect(m.files).toEqual([
      'test/fixtures/old-pricer/full-ladder.json',
      'test/fixtures/old-pricer/full-ladder-inputs.json',
      'test/fixtures/old-pricer/ladder-pure.json',
      'test/fixtures/old-pricer/record-body.json',
      'test/fixtures/old-pricer/summarise.json',
      'test/fixtures/old-pricer/summarise-inputs.json',
    ]);
    const digest = rulesDigest(filesOf(m.files));
    expect(checkRulesVersion({ manifest: m, constant: PRICING_RULES_VERSION, digest })).toBeNull();

    // One byte of summarise.json changed in memory, never on disk.
    const moved = rulesDigest(
      filesOf(m.files, (path, text) =>
        path.endsWith('/summarise.json') ? `${text.slice(0, -1)} ` : text,
      ),
    );
    expect(moved).not.toBe(digest);
    const message = checkRulesVersion({
      manifest: m,
      constant: PRICING_RULES_VERSION,
      digest: moved,
    });
    expect(message).toContain(m.digest);
    expect(message).toContain(moved);

    const version = checkRulesVersion({ manifest: m, constant: PRICING_RULES_VERSION + 1, digest });
    expect(version).toContain(String(m.version));
    expect(version).toContain(String(PRICING_RULES_VERSION + 1));
  });
});
