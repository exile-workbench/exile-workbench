// The image check record (S11 R20 amended, D-S11-17): stream `export-pg-images`, one line per image a run hashed to its name with the stat taken before the read; the latest line per sha256 is what a later verify trusts.
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import type { ExportPgStore } from '@exile-workbench/store';
import type { ImageStamp } from '../images/png.ts';

const ImageCheckSchema = z.looseObject({
  v: z.literal(1),
  sha256: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
});

/** One image hashed to its name and the stat taken before the read. */
export type ImageCheck = { readonly sha256: string; readonly stamp: ImageStamp };

/** sha256 to the stat its latest check recorded. */
export type ImageChecks = ReadonlyMap<string, ImageStamp>;

/** One check line. */
const imageCheckLine = (sha256: string, stamp: ImageStamp): string =>
  JSON.stringify({ v: 1, sha256, size: stamp.size, mtimeMs: stamp.mtimeMs });

/** R21 with D-S11-17: the image checks the record lacks, then the report line; the first refusal as `<stream>: <error>`, else null. */
export const appendRunRecord = async (
  store: Pick<ExportPgStore, 'appendImageChecks' | 'appendRun'>,
  at: {
    readonly verified: { readonly images: { readonly fresh: readonly ImageCheck[] } };
    readonly line: string;
    readonly signal: AbortSignal;
  },
): Promise<string | null> => {
  const checks = at.verified.images.fresh.map((check) => imageCheckLine(check.sha256, check.stamp));
  const checked = await store.appendImageChecks(checks, at.signal);
  if (!checked.ok) {
    return `export-pg-images: ${JSON.stringify(checked.error)}`;
  }
  const appended = await store.appendRun(at.line, at.signal);
  return appended.ok ? null : `export-pg-runs: ${JSON.stringify(appended.error)}`;
};

/** Every recorded check, the later line of a sha256 winning; a stream that cannot be read trusts nothing, so every image is read. */
export const readImageChecks = async (
  store: Pick<ExportPgStore, 'scanStream'>,
): Promise<ImageChecks> => {
  const checks = new Map<string, ImageStamp>();
  const scanned = await store.scanStream('export-pg-images', (line) => {
    const parsed = parseJson(line.text, ImageCheckSchema, 'export-pg image check');
    if (parsed.ok) {
      checks.set(parsed.value.sha256, { size: parsed.value.size, mtimeMs: parsed.value.mtimeMs });
    }
  });
  return scanned.ok ? checks : new Map();
};
