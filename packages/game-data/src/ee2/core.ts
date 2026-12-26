// The EE2 core loader (S6 R14): loads the generated EE2 bundle by its injected URL, binds its data reader and runs init('en') and updateConfig once: createEe2CoreLoader.

/** EE2's parseClipboard and createPresets, untyped past the bundle edge: Task 8's buildInput narrows what it reads. */
export type Ee2Core = {
  parseClipboard: (text: string) => unknown;
  createPresets: (item: unknown, opts: unknown) => unknown;
};

/** S13 R39: EE2's pseudo rules and its stat table by ref, untyped past the bundle edge: `pseudoTablesOf` narrows them. */
export type Ee2PseudoSource = {
  readonly pseudoRules: unknown;
  readonly statByRef: (ref: string) => unknown;
};

/** The generated bundle's exports (build/ensure-bundle.ts writes it, gitignored, so no static import). */
type Ee2CoreModule = Ee2Core & {
  init: (lang: string) => Promise<void>;
  updateConfig: (config: unknown) => void;
  bindData: (read: (relPath: string) => Uint8Array | null) => void;
};

const MEMBERS = [
  'parseClipboard',
  'createPresets',
  'init',
  'updateConfig',
  'bindData',
  'STAT_BY_REF_V2',
] as const;

const isEe2CoreModule = (mod: unknown): mod is Ee2CoreModule =>
  typeof mod === 'object' &&
  mod !== null &&
  MEMBERS.every((name) => typeof Reflect.get(mod, name) === 'function') &&
  Array.isArray(Reflect.get(mod, 'PSEUDO_RULES'));

/** A fresh install's members, as R14 names them: the parse path reads the language and the price-check widget's savedAugments. */
const freshConfig = () => ({
  fontSize: 16,
  language: 'en',
  accountName: '',
  widgets: [{ wmType: 'price-check', savedAugments: {} }],
});

type Deps = { readBytes: (relPath: string) => Uint8Array | null; bundleUrl: URL };

const load = async (deps: Deps): Promise<Ee2Core & Ee2PseudoSource> => {
  // eslint-disable-next-line no-restricted-syntax -- R14: the bundle is generated and gitignored, its URL is injected (plan C3), never a literal path
  const mod: unknown = await import(deps.bundleUrl.href);
  if (!isEe2CoreModule(mod)) {
    throw new Error(
      `ee2 core: ${deps.bundleUrl.href} lacks one of ${MEMBERS.join(', ')}, PSEUDO_RULES`,
    );
  }
  mod.bindData(deps.readBytes);
  await mod.init('en');
  mod.updateConfig(freshConfig());
  return {
    parseClipboard: mod.parseClipboard,
    createPresets: mod.createPresets,
    // EE2's own export names. STAT_BY_REF_V2 is a `let` its init assigns: read through the module at each call.
    pseudoRules: Reflect.get(mod, 'PSEUDO_RULES'),
    statByRef: (ref) => {
      const lookup: unknown = Reflect.get(mod, 'STAT_BY_REF_V2');
      if (typeof lookup !== 'function') {
        return undefined;
      }
      const line: unknown = Reflect.apply(lookup, undefined, [ref]);
      return line;
    },
  };
};

/** A loader that loads the bundle and runs its init on the first call and answers the same core on every later call; a failed load is retried on the next call. */
export const createEe2CoreLoader = (deps: Deps): (() => Promise<Ee2Core & Ee2PseudoSource>) => {
  let pending: Promise<Ee2Core & Ee2PseudoSource> | null = null;
  return async () => {
    pending ??= load(deps).catch((error: unknown) => {
      pending = null;
      throw new Error('ee2 core: the EE2 bundle did not load', { cause: error });
    });
    return pending;
  };
};
