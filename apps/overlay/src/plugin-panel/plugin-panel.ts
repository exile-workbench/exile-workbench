// The overlay's plugin panels (S48 D-S48-6, R14): the ready panels of this game read from main's `/ew/plugins`, a panel's
// module mounted with its `overlayApi`, every call on main's own origin. Main adds the token; nothing here holds it.
import { parseJson, type Result } from '@exile-workbench/contracts';
import { PluginPanelsAnswerSchema, type PluginPanel } from '@exile-workbench/contracts/plugins';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';

/** S48 Timers: the panel's fetch from the overlay. */
const PANEL_FETCH_MS = 3000;

export type PanelGame = 'poe1' | 'poe2';

/** What a plugin's panel module is handed (D-S48-6). */
export type OverlayApi = {
  /** A call to the plugin's own routes, `path` relative to `/v1/plugins/<name>/`. */
  readonly fetch: (path: string, init: Parameters<DoorFetch>[1]) => ReturnType<DoorFetch>;
  /** Opens an `https:` URL in the default browser; false (and nothing opened) for any other. */
  readonly openExternal: (url: string) => Promise<boolean>;
  readonly game: () => PanelGame;
};

/** The host's ports: main's origin (`mainOriginFetch`), the module import and the fetch deadline. */
export type PanelDeps = {
  readonly fetch: DoorFetch;
  readonly importModule: (url: string) => Promise<unknown>;
  readonly timeout: (ms: number) => AbortSignal;
  /** Main's word that the daemon is (re)connected; the returned function unsubscribes. */
  readonly onDaemonReady: (listener: () => void) => () => void;
};

export type ListedPanel = PluginPanel;

/**
 * `load` with a new address after each failure: a browser keeps a failed import under its URL for the page's whole life,
 * so the same URL never loads again.
 */
export const importAgain = (load: PanelDeps['importModule']): PanelDeps['importModule'] => {
  const failed = new Map<string, number>();
  return async (url) => {
    const tries = failed.get(url) ?? 0;
    try {
      return await load(tries === 0 ? url : `${url}?try=${String(tries)}`);
    } catch (error) {
      failed.set(url, tries + 1);
      throw error;
    }
  };
};

/** One build of one plugin's panel: a new hash is a new card. */
export const panelKey = (panel: ListedPanel): string => `${panel.name}/${panel.panel.hash}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (error: string): Result<never, string> => ({ ok: false, error });

/** The ready panels of `game`, or why main gave none (main, the daemon or the answer failed). */
export const listPanels = async (
  game: PanelGame,
  deps: PanelDeps,
): Promise<Result<ListedPanel[], string>> => {
  try {
    const response = await deps.fetch(`/ew/plugins?game=${game}`, {
      method: 'GET',
      signal: deps.timeout(PANEL_FETCH_MS),
    });
    const parsed = parseJson(await response.text(), PluginPanelsAnswerSchema, 'PluginPanelsAnswer');
    return parsed.ok && response.status === 200
      ? { ok: true, value: [...parsed.value.panels] }
      : refused(`main answered ${String(response.status)}`);
  } catch (error) {
    return refused(messageOf(error));
  }
};

const isHttps = (url: string): boolean => URL.canParse(url) && new URL(url).protocol === 'https:';

export const overlayApiOf = (name: string, game: PanelGame, deps: PanelDeps): OverlayApi => ({
  fetch: async (path, init) =>
    deps.fetch(`/ew/plugins/${name}/api/${path.replace(/^\/+/u, '')}`, init),
  openExternal: async (url) => {
    if (!isHttps(url)) {
      return false;
    }
    const response = await deps.fetch(`/ew/plugins/${name}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    return response.status === 200;
  },
  game: () => game,
});

const isGone = async (left: AbortSignal): Promise<void> => {
  if (!left.aborted) {
    await new Promise((resolve) => {
      left.addEventListener('abort', resolve, { once: true });
    });
  }
};

/**
 * Imports the panel's module from main's origin and calls its default `mount(element, overlayApi)`. A function the mount
 * answers is called once when the panel is gone (`left`), as a Hub view's is (R31, R32); its fault is its own by then.
 */
export const mountPanel = async (
  element: HTMLElement,
  panel: ListedPanel,
  at: { readonly game: PanelGame; readonly deps: PanelDeps; readonly left: AbortSignal },
): Promise<void> => {
  const module = await at.deps.importModule(
    `/ew/plugins/${panel.name}/${panel.panel.hash}/${panel.panel.file}`,
  );
  const mount: unknown =
    typeof module === 'object' && module !== null ? Reflect.get(module, 'default') : undefined;
  if (typeof mount !== 'function') {
    throw new TypeError('the module has no default mount function');
  }
  const leave: unknown = await Reflect.apply(mount, undefined, [
    element,
    overlayApiOf(panel.name, at.game, at.deps),
  ]);
  if (typeof leave === 'function') {
    isGone(at.left)
      .then(async () => {
        await Reflect.apply(leave, undefined, []);
      })
      .catch(() => undefined);
  }
};

/** The raw cause, drawn small under the host's own sentence. */
export const failureText = messageOf;
