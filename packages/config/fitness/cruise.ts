// The fitness tests' one dependency-cruiser run (in process, the real depcruise.cjs) and the registry check TS-MOD-12 reads from its graph.
// eslint-disable-next-line no-restricted-imports -- the module folders on disk are the independent list the cruised graph is checked against
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise as runCruise } from 'dependency-cruiser';
import extractDepcruiseOptions from 'dependency-cruiser/config-utl/extract-depcruise-options';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

type CruisedModule = { readonly source: string; readonly resolved: readonly string[] };
export type Violation = { readonly rule: string; readonly from: string; readonly to: string };
export type Cruise = {
  readonly modules: readonly CruisedModule[];
  readonly totalCruised: number;
  // The CLI's exit with the err reporter: the count of error-severity violations.
  readonly exitCode: number;
  readonly violations: readonly Violation[];
};

export const MODULES_DIR = 'apps/daemon/src/modules';
const MODULE_FILE = /^apps\/daemon\/src\/modules\/([^/]+)\//u;
const MODULE_INDEX = /^apps\/daemon\/src\/modules\/([^/]+)\/index\.ts$/u;
export const REGISTRY = 'apps/daemon/src/modules.ts';

export const repoRoot = (): string => fileURLToPath(new URL('../../../', import.meta.url));

// Each planted tree is cruised from its own root, so its paths read apps/... and packages/... as the rules expect.
export const tree = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/${name}/`, import.meta.url));

/** What a cruise reads: the whole tree, or `paths` with every module `includeOnly` does not match left out. */
type Reach = { readonly paths: readonly string[]; readonly includeOnly?: string };

/** In process, from the tree's own root. A throw or an empty graph is "did not run", never a pass. */
export const cruise = async (
  cwd: string,
  { paths, includeOnly }: Reach = { paths: ['.'] },
): Promise<Cruise> => {
  const tsConfig = join(cwd, 'tsconfig.json');
  const options = await extractDepcruiseOptions(
    fileURLToPath(new URL('../depcruise.cjs', import.meta.url)),
  );
  let result: Awaited<ReturnType<typeof runCruise>>;
  try {
    result = await runCruise(
      [...paths],
      {
        ...options,
        baseDir: cwd,
        tsConfig: { fileName: tsConfig },
        ...(includeOnly === undefined ? {} : { includeOnly: { path: includeOnly } }),
      },
      {},
      { tsConfig: extractTSConfig(tsConfig) },
    );
  } catch (error) {
    throw new Error(`depcruise did not run on ${cwd}`, { cause: error });
  }
  const { output } = result;
  if (typeof output === 'string' || output.summary.totalCruised === 0) {
    throw new Error(`depcruise did not run on ${cwd}: no module was cruised`);
  }
  return {
    modules: output.modules.map((m) => ({
      source: m.source,
      resolved: m.dependencies.map((d) => d.resolved),
    })),
    totalCruised: output.summary.totalCruised,
    exitCode: output.summary.error,
    violations: output.summary.violations.map((v) => ({
      rule: v.rule.name,
      from: v.from,
      to: v.to,
    })),
  };
};

/** The registry and the module folders alone, the edges between them kept: a cruise of the whole repo takes 5 s to show the same. */
export const cruiseModules = async (cwd: string): Promise<Cruise> =>
  cruise(cwd, {
    paths: [REGISTRY, MODULES_DIR],
    includeOnly: String.raw`^apps/daemon/src/modules(\.ts$|/)`,
  });

export const sources = (result: Cruise): readonly string[] => result.modules.map((m) => m.source);

/**
 * TS-MOD-12: every file of a module folder whose index.ts modules.ts does not import. A folder holding
 * only migrations/*.sql is not cruised, so it passes until its module lands (R20).
 */
export const unregisteredFiles = (result: Cruise): readonly string[] => {
  const registry = result.modules.find((m) => m.source === REGISTRY);
  const registered = new Set((registry?.resolved ?? []).map((p) => MODULE_INDEX.exec(p)?.[1]));
  return sources(result).filter((source) => {
    const folder = MODULE_FILE.exec(source)?.[1];
    return folder !== undefined && !registered.has(folder);
  });
};

/** The name of every daemon module folder under `root`, none when the modules folder is absent. */
export const moduleNames = (root: string): readonly string[] =>
  existsSync(join(root, MODULES_DIR))
    ? readdirSync(join(root, MODULES_DIR), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];

/** modules.ts and every module index.ts on disk under `root`: the files a cruise of `root` must have read. */
export const moduleEntries = (root: string): readonly string[] => [
  REGISTRY,
  ...moduleNames(root)
    .map((name) => `${MODULES_DIR}/${name}/index.ts`)
    .filter((file) => existsSync(join(root, file))),
];
