// The report file (S18 R26, S30 R7): written to the game's scratch folder, then renamed to grading\<game>\<runStamp>.json; a report that fails its schema or an existing name is never written.
// eslint-disable-next-line no-restricted-imports -- R26 writes one report file per run and renames it on one volume
import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GradeReportSchema, type GradeReport } from '@exile-workbench/pricing';
import { pathsOf } from './args.ts';

/** The file calls of a report, injected by the scratch test (S30 AC9). */
export type ReportFs = {
  readonly access: (path: string) => Promise<void>;
  readonly mkdir: (path: string, o: { readonly recursive: true }) => Promise<unknown>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly writeFile: (path: string, text: string) => Promise<void>;
};

const nodeFs: ReportFs = { access, mkdir, rename, writeFile } as const;

const exists = async (fs: ReportFs, path: string): Promise<boolean> =>
  fs.access(path).then(
    () => true,
    () => false,
  );

/** Writes `report` as `<dataDir>\grading\<its game>\<stamp>.json` and answers its path; throws when it fails its schema or the name exists. */
export const writeReport = async (input: {
  readonly dataDir: string;
  readonly stamp: string;
  readonly report: GradeReport;
  readonly fs?: ReportFs;
}): Promise<string> => {
  const fs = input.fs ?? nodeFs;
  const parsed = GradeReportSchema.safeParse(input.report);
  if (!parsed.success) {
    throw new Error(`grading report fails its schema: ${parsed.error.message}`);
  }
  const name = `${input.stamp}.json`;
  const { tmp: scratch, reports } = pathsOf({ dataDir: input.dataDir, game: parsed.data.game });
  const tmp = join(scratch, name);
  const final = join(reports, name);
  await fs.mkdir(reports, { recursive: true });
  if (await exists(fs, final)) {
    throw new Error(`${final} exists: a report file is never rewritten`);
  }
  await fs.writeFile(tmp, `${JSON.stringify(parsed.data, null, 2)}\n`);
  await fs.rename(tmp, final);
  return final;
};
