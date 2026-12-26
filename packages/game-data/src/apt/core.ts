// The APT core loader (S23 R4, R6, R7): loads the generated APT bundle by its injected URL, binds its data door and runs
// APT's data init for `en` and its config once per loader: createAptCoreLoader. The twin of `ee2/core.ts`.

/** APT's members past the bundle edge, untyped: the PoE1 rung 0 and request builder narrow what they read. */
export type AptCore = {
  readonly parseClipboard: (text: string) => unknown;
  readonly createPresets: (item: unknown, opts: unknown) => unknown;
  readonly createTradeRequest: (filters: unknown, stats: unknown, item: unknown) => unknown;
  readonly pseudoRules: unknown;
  /** APT's items table in its own order, every record whose line holds `includes`. */
  readonly itemsWith: (includes: string) => readonly unknown[];
  readonly statByRef: (ref: string) => unknown;
  /** Every stat of APT's table whose line holds `includes`. */
  readonly statsWith: (includes: string) => readonly unknown[];
};

type ReadBytes = (relPath: string) => Uint8Array | null;

/** The generated bundle's exports (build/ensure-apt-bundle.ts writes it, gitignored, so no static import). */
type AptCoreModule = {
  readonly init: (lang: string) => Promise<void>;
  readonly updateConfig: (config: unknown) => void;
  readonly bindData: (read: ReadBytes) => void;
  readonly parseClipboard: AptCore['parseClipboard'];
  readonly createPresets: AptCore['createPresets'];
  readonly createTradeRequest: AptCore['createTradeRequest'];
};

const MEMBERS = [
  'init',
  'updateConfig',
  'bindData',
  'parseClipboard',
  'createPresets',
  'createTradeRequest',
  'STAT_BY_REF_V2',
  'ITEMS_ITERATOR',
  'STATS_ITERATOR',
] as const;

const isAptCoreModule = (mod: unknown): mod is AptCoreModule =>
  typeof mod === 'object' &&
  mod !== null &&
  MEMBERS.every((name) => typeof Reflect.get(mod, name) === 'function') &&
  Array.isArray(Reflect.get(mod, 'PSEUDO_RULES'));

const isIterable = (value: unknown): value is Iterable<unknown> =>
  typeof value === 'object' && value !== null && Symbol.iterator in value;

/**
 * R6: a fresh install's members (`apt: web/Config.ts:117-118`, `:163-164`): `en` on `pc-ggg` and one price-check widget
 * with the defaults of its `initInstance` (`apt: web/price-check/PriceCheckWindow.vue:96-119`). APT's own
 * `defaultConfig` walks the widget registry, whose `.vue` modules the bundle loads empty.
 */
const freshConfig = () =>
  ({
    fontSize: 16,
    language: 'en',
    realm: 'pc-ggg',
    useIntlSite: false,
    accountName: '',
    widgets: [
      {
        wmId: 1,
        wmType: 'price-check',
        wmTitle: '',
        wmWants: 'hide',
        wmZorder: 'exclusive',
        wmFlags: ['hide-on-blur', 'menu::skip'],
        showRateLimitState: false,
        apiLatencySeconds: 2,
        collapseListings: 'api',
        smartInitialSearch: true,
        lockedInitialSearch: true,
        activateStockFilter: false,
        builtinBrowser: false,
        hotkey: 'D',
        hotkeyHold: 'Ctrl',
        hotkeyLocked: 'Ctrl + Alt + D',
        showSeller: false,
        searchStatRange: 10,
        showCursor: true,
        requestPricePrediction: false,
        merchantOnly: true,
        defaultCurrency: null,
      },
    ],
  }) as const;

/** A `let` APT's init assigns: read through the module at each call, never once at load. */
const callLive = (mod: object, name: string, args: readonly unknown[]): unknown => {
  const fn: unknown = Reflect.get(mod, name);
  return typeof fn === 'function' ? Reflect.apply(fn, undefined, args) : undefined;
};

type Deps = { readonly readBytes: ReadBytes; readonly bundleUrl: URL };

const load = async (deps: Deps): Promise<AptCore> => {
  // eslint-disable-next-line no-restricted-syntax -- R4: the bundle is generated and gitignored, its URL is injected, never a literal path
  const mod: unknown = await import(deps.bundleUrl.href);
  if (!isAptCoreModule(mod)) {
    throw new Error(
      `apt core: ${deps.bundleUrl.href} lacks one of ${MEMBERS.join(', ')}, PSEUDO_RULES`,
    );
  }
  mod.bindData(deps.readBytes);
  await mod.init('en');
  mod.updateConfig(freshConfig());
  return {
    parseClipboard: mod.parseClipboard,
    createPresets: mod.createPresets,
    createTradeRequest: mod.createTradeRequest,
    pseudoRules: Reflect.get(mod, 'PSEUDO_RULES'),
    itemsWith: (includes) => {
      const items = callLive(mod, 'ITEMS_ITERATOR', [includes]);
      return isIterable(items) ? [...items] : [];
    },
    statByRef: (ref) => callLive(mod, 'STAT_BY_REF_V2', [ref]),
    statsWith: (includes) => {
      const stats = callLive(mod, 'STATS_ITERATOR', [includes]);
      return isIterable(stats) ? [...stats] : [];
    },
  };
};

/**
 * A loader that loads the bundle and runs its init on the first call and answers the same core on every later call
 * (R6: init once); a failed load is retried on the next call.
 */
export const createAptCoreLoader = (deps: Deps): (() => Promise<AptCore>) => {
  let pending: Promise<AptCore> | null = null;
  return async () => {
    pending ??= load(deps).catch((error: unknown) => {
      pending = null;
      throw new Error('apt core: the APT bundle did not load', { cause: error });
    });
    return pending;
  };
};
