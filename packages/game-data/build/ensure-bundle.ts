// Builds the EE2 core bundle for Node (S6 R14, amended 11.12.2026) into packages/game-data/generated/ when it is missing or its key changed: ensureEe2CoreBundle.
// It patches its own copy of vendor/ee2's renderer/src and ipc (generated/ee2-tree-XXXXXX/, one per build, removed after it) with the daemon patches (ee2-patches.ts), as the APT twin does.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fnv1a from '@sindresorhus/fnv1a';
import { parseJson } from '@exile-workbench/contracts';
import { build, type Plugin } from 'esbuild';
import { z } from 'zod';
import { CORE_BUILD, asciiText, posix, readKey, writeAtomic } from './bundle-files.ts';
import { EE2_STUBS, coreKey, ee2Pin } from './core-key.ts';
import { EE2_DAEMON_PATCHES } from './ee2-patches.ts';
import { withPatchedTree } from './patched-tree.ts';
import { readEe2Tables, readSupplement, withSupplement } from './supplement.ts';

/** The data EE2's init reads as it stands, relative to its data folder: English only (R8, R14). Its items and stats go through the supplement. */
const DATA_FILES = [
  'item-drop.json',
  'patrons.json',
  'en/client_strings.js',
  'en/app_i18n.json',
] as const;

/** EE2's pseudo filters: `PSEUDO_RULES` is module-private there, the bundle appends its export (P5). */
const PSEUDO_FILE = 'web/price-check/filters/pseudo/index.ts';

/** The bundle's entry: EE2's init, config, parser and presets, and the inject file's data door. */
const ENTRY = [
  ['init', 'assets/data/index.ts'],
  ['updateConfig', 'web/Config.ts'],
  ['parseClipboard', 'parser/index.ts'],
  ['createPresets', 'web/price-check/filters/create-presets.ts'],
  // S13 R39 (S13b plan decision P5): EE2's own pseudo rules and its stat table, which the pseudo reader folds over.
  ['PSEUDO_RULES', PSEUDO_FILE],
  ['STAT_BY_REF_V2', 'assets/data/index.ts'],
] as const;

const statSchema = z.object({
  ref: z.string(),
  matchers: z.array(z.object({ string: z.string(), advanced: z.string().optional() })),
});
const statLineSchema = z.union([z.object({ stats: z.array(statSchema) }), statSchema]);
// A few lines carry no name or refName: EE2's own index keys them as `NS::undefined`, so this port does too.
const itemLineSchema = z.object({
  namespace: z.string(),
  name: z.string().optional(),
  refName: z.string().optional(),
});

type Row = { hash: number; start: number };
type Line = { start: number; text: string };

/** The repo's folders the bundle reads and writes. */
const layout = () => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const source = join(repo, 'vendor', 'ee2');
  return {
    repo,
    build: join(repo, 'packages', 'game-data', 'build'),
    out: join(repo, 'packages', 'game-data', 'generated'),
    nodeModules: join(repo, 'packages', 'game-data', 'node_modules'),
    source,
    // No daemon patch touches the data: it is read from the checkout.
    data: join(source, 'renderer', 'public', 'data'),
  };
};

/** The layout with the sources of one build's own patched tree. */
const onTree = (at: ReturnType<typeof layout>, tree: string) => ({
  ...at,
  ipc: join(tree, 'ipc'),
  src: join(tree, 'renderer', 'src'),
});

type Layout = ReturnType<typeof onTree>;

/** The prefix of each build's own patched copy under generated/ (git-ignored with the folder). */
const TREE_PREFIX = 'ee2-tree-';

const hash32 = (text: string): number => Number(fnv1a(text, { size: 32 }));

/** Each ndjson line with its string offset, as EE2's make-index-files.mjs walks it. */
const lines = (ndjson: string): Line[] => {
  const out: Line[] = [];
  for (let start = 0; start !== ndjson.length;) {
    const end = ndjson.indexOf('\n', start);
    out.push({ start, text: ndjson.slice(start, end) });
    start = end + 1;
  }
  return out;
};

const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const result = parseJson(text, schema, name);
  if (!result.ok) {
    throw new Error(`ee2 core: a ${name} line does not parse: ${JSON.stringify(result.error)}`);
  }
  return result.value;
};

/** A sorted (hash, start) table as EE2's Uint32Array index file. */
const indexBytes = (rows: Row[]): Uint8Array => {
  const data = new Uint32Array(rows.length * 2);
  rows
    .toSorted((a, b) => a.hash - b.hash)
    .forEach((row, i) => {
      data[i * 2] = row.hash;
      data[i * 2 + 1] = row.start;
    });
  return new Uint8Array(data.buffer);
};

const statIndexes = (ndjson: string): [string, Uint8Array][] => {
  const statsByRef: Row[] = [];
  const matchers: Row[] = [];
  for (const { start, text } of lines(ndjson)) {
    const line = parsed(text, statLineSchema, 'stats.ndjson');
    for (const stat of 'stats' in line ? line.stats : [line]) {
      statsByRef.push({ start, hash: hash32(stat.ref) });
      for (const m of stat.matchers) {
        matchers.push({ start, hash: hash32(m.advanced ?? m.string) });
      }
    }
  }
  return [
    ['en/stats-ref.index.bin', indexBytes(statsByRef)],
    ['en/stats-matcher.index.bin', indexBytes(matchers)],
  ];
};

const itemIndexes = (ndjson: string): [string, Uint8Array][] => {
  const byKey = new Map<string, { name: Row; ref: Row }>();
  for (const { start, text } of lines(ndjson)) {
    const item = parsed(text, itemLineSchema, 'items.ndjson');
    const key = `${item.namespace}::${String(item.refName)}`;
    if (!byKey.has(key)) {
      const name = hash32(`${item.namespace}::${String(item.name)}`);
      byKey.set(key, { name: { hash: name, start }, ref: { hash: hash32(key), start } });
    }
  }
  const items = [...byKey.values()];
  return [
    ['en/items-name.index.bin', indexBytes(items.map((i) => i.name))],
    ['en/items-ref.index.bin', indexBytes(items.map((i) => i.ref))],
  ];
};

/** EE2's path aliases (renderer/tsconfig.json) and the stub table (core-key.ts). */
const ee2Resolve = (at: Layout): Plugin => {
  const stubs = new Map<string, string>(Object.entries(EE2_STUBS));
  const inSrc = (importer: string): boolean => !relative(at.src, importer).startsWith('..');
  return {
    name: 'ee2-core',
    setup(b) {
      b.onResolve({ filter: /^(@\/|@ipc\/|\.\/Cache$)/ }, async (args) => {
        if (!inSrc(args.importer)) {
          return undefined;
        }
        const stub = stubs.get(args.path);
        if (stub !== undefined) {
          return { path: join(at.build, stub) };
        }
        const [prefix, dir] = args.path.startsWith('@/') ? ['@/', at.src] : ['@ipc/', at.ipc];
        return args.path.startsWith(prefix)
          ? b.resolve(`./${args.path.slice(prefix.length)}`, { resolveDir: dir, kind: args.kind })
          : undefined;
      });
      // P5: an EE2 bump that renames the array fails esbuild on this export and on the entry's re-export.
      const pseudo = join(at.src, PSEUDO_FILE);
      b.onLoad({ filter: /[\\/]filters[\\/]pseudo[\\/]index\.ts$/ }, (args) =>
        args.path === pseudo
          ? {
              contents: `${readFileSync(args.path, 'utf8')}\nexport { PSEUDO_RULES };\n`,
              loader: 'ts',
              resolveDir: dirname(args.path),
            }
          : undefined,
      );
    },
  };
};

const bundleText = async (at: Layout): Promise<string> => {
  const inject = posix(join(at.build, 'inject-globals.ts'));
  const contents = [
    ...ENTRY.map(
      ([name, file]) => `export { ${name} } from ${JSON.stringify(posix(join(at.src, file)))};`,
    ),
    `export { fetch as dataFetch, bindData } from ${JSON.stringify(inject)};`,
  ].join('\n');
  const out = await build({
    stdin: { contents, resolveDir: at.src, loader: 'ts' },
    ...CORE_BUILD,
    nodePaths: [at.nodeModules],
    inject: [inject],
    plugins: [ee2Resolve(at)],
  });
  const file = out.outputFiles[0];
  if (file === undefined) {
    throw new Error('ee2 core: esbuild wrote no output');
  }
  return asciiText(file.text, 'ee2 core');
};

/** Builds generated/ee2-core.mjs and its data folder (EE2's English data and *.index.bin) when missing or when the key changed, and answers the bundle's URL. */
export const ensureEe2CoreBundle = async (): Promise<URL> => {
  const at = layout();
  const key = coreKey(at.repo);
  const bundlePath = join(at.out, 'ee2-core.mjs');
  const keyPath = join(at.out, 'ee2-core.key');
  if (readKey(keyPath) !== key || !existsSync(bundlePath)) {
    // The old key goes first: a build that fails after the tree is patched leaves no key, so the next run rebuilds.
    rmSync(keyPath, { force: true });
    const text = await withPatchedTree(
      {
        source: at.source,
        patchDir: join(at.repo, 'patches', 'ee2'),
        patches: EE2_DAEMON_PATCHES,
        // EE2's tsconfig.json decides how esbuild reads its TS (module order through its import cycles): copied with the source.
        folders: ['renderer/src', 'renderer/tsconfig.json', 'ipc'],
        vendor: 'ee2',
        pin: ee2Pin(at.repo),
        fail: (_code, message) => new Error(`ee2 core: ${message}`),
      },
      { parent: at.out, prefix: TREE_PREFIX },
      async (tree) => bundleText(onTree(at, tree)),
    );
    for (const file of DATA_FILES) {
      writeAtomic(join(at.out, 'data', file), readFileSync(join(at.data, file)));
    }
    const merged = withSupplement(readEe2Tables(join(at.data, 'en')), readSupplement(at.repo));
    const items = asciiText(merged.items, 'items.ndjson');
    const stats = asciiText(merged.stats, 'stats.ndjson');
    writeAtomic(join(at.out, 'data', 'en', 'items.ndjson'), items);
    writeAtomic(join(at.out, 'data', 'en', 'stats.ndjson'), stats);
    // The indexes are of the merged texts, the ones written beside them.
    const indexes = [...statIndexes(stats), ...itemIndexes(items)];
    for (const [file, bytes] of indexes) {
      writeAtomic(join(at.out, 'data', file), bytes);
    }
    writeAtomic(bundlePath, text);
    writeAtomic(keyPath, `${key}\n`);
  }
  return pathToFileURL(bundlePath);
};
