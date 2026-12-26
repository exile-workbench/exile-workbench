// The one disk reader of the old-pricer fixtures: readFixture, then contracts' parseJson against the file's schema, and the PROVENANCE.md sha256 rows.
import { createHash } from 'node:crypto';
import { parseJson } from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import type { z } from 'zod';

export const OLD_PRICER_FOLDER = 'packages/pricing/test/fixtures/old-pricer';

/** The repo-relative path of a copy under the old-pricer fixture folder. */
export const oldPricerPath = (file: string): string => `${OLD_PRICER_FOLDER}/${file}`;

/** Reads one fixture and parses it against its schema, throwing with the first issues on a mismatch. */
export const loadFixture = <T>(
  repoRelPath: string,
  schema: z.ZodType<T>,
  schemaName: string,
): T => {
  const parsed = parseJson(readFixture(repoRelPath), schema, schemaName);
  if (!parsed.ok) {
    throw new Error(
      `${repoRelPath} does not match ${schemaName}: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`,
    );
  }
  return parsed.value;
};

const ROW = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|\s*(yes|no)\s*\|.*\|$/;

type ProvenanceRow = {
  readonly fixture: string;
  readonly source: string;
  readonly sha256: string;
  readonly scrubbed: string;
};

export const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** The table rows of PROVENANCE.md: copy path, old source path, sha256 and scrub state. */
export const provenanceRows = (): ProvenanceRow[] =>
  readFixture(oldPricerPath('PROVENANCE.md'))
    .split('\n')
    .map((line) => ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, fixture = '', source = '', hash = '', scrubbed = '']) => ({
      fixture,
      source,
      sha256: hash,
      scrubbed,
    }));
