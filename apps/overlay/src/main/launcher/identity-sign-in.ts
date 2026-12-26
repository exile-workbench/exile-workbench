// The sign-in of a plugin's identity (S48 R40 to R43, S16 R57, R58): the identities the ready plugins offer, read for the
// tray, the plugin's `prepare` before any window, one login window per identity through the proxy the plugin named, and
// the session handed to the plugin's own route. Mediator between the plugin hop, the tray and createTradeLogin.
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import {
  PluginsAnswerSchema,
  PluginSignInAskSchema,
  PluginSignInListSchema,
  PluginSignInPreparedSchema,
  PluginSignInSavedSchema,
  SIGN_IN_ASK,
} from '@exile-workbench/contracts/plugins';
import type { z } from 'zod';
import type { DaemonBus } from '../daemon-client/bus.ts';
import type { PluginHop } from '../ew-plugin-routes.ts';
import type { IdentitySaved } from './login-check.ts';
import type { TradeLogin, TradeLoginDeps } from './login-window.ts';

/** One tray item: an identity of a ready plugin. */
export type SignInItem = { readonly plugin: string; readonly id: string; readonly title: string };

/**
 * R57: in memory, one per identity, never home's; the dot is in no plugin name or id, so two identities never share one.
 * @public the e2e harness opens the window as main does.
 */
export const signInPartition = ({ plugin, id }: Pick<SignInItem, 'plugin' | 'id'>): string =>
  `ew-sign-in.${plugin}.${id}`;

const routeOf = ({ plugin, id }: Pick<SignInItem, 'plugin' | 'id'>, end: string): string =>
  `/v1/plugins/${plugin}/sign-in/${id}/${end}`;

type Asked = Result<unknown, string>;

/** A hop's JSON answer of status 200, or what failed in words that hold no body. */
const ask = async (
  hop: PluginHop,
  call: { readonly method: 'GET' | 'POST'; readonly path: string; readonly body: string | null },
): Promise<Asked> => {
  const answer = await hop({ ...call, gone: new AbortController().signal });
  if (answer.kind !== 'answer') {
    return { ok: false, error: `the daemon could not be asked (${answer.kind})` };
  }
  if (answer.status !== 200) {
    return { ok: false, error: `the plugin answered HTTP ${String(answer.status)}` };
  }
  const json = parseJsonText(new TextDecoder().decode(answer.bytes));
  return json.ok ? { ok: true, value: json.value } : { ok: false, error: 'its answer is no JSON' };
};

const parsed = <T>(asked: Asked, schema: z.ZodType<T>): Result<T, string> => {
  if (!asked.ok) {
    return asked;
  }
  const read = schema.safeParse(asked.value);
  return read.success
    ? { ok: true, value: read.data }
    : { ok: false, error: 'its answer is unreadable' };
};

/** R40: the identities of every ready plugin that answers its list; a plugin that does not offers none. */
const listSignIns = async (hop: PluginHop): Promise<readonly SignInItem[]> => {
  const rows = parsed(
    await ask(hop, { method: 'GET', path: '/v1/plugins', body: null }),
    PluginsAnswerSchema,
  );
  const ready = rows.ok ? rows.value.plugins.filter((row) => row.state === 'ready') : [];
  const lists = await Promise.all(
    ready.map(async ({ name }) => {
      const path = `/v1/plugins/${name}/sign-in`;
      const list = parsed(
        await ask(hop, { method: 'GET', path, body: null }),
        PluginSignInListSchema,
      );
      return list.ok
        ? list.value.identities.map(({ id, title }) => ({ plugin: name, id, title }))
        : [];
    }),
  );
  return lists.flat();
};

/**
 * R42: the value in the body only; an answer that did not come, or not as JSON, leaves the end unknown.
 * @public the e2e harness saves as main does.
 */
export const saveThrough =
  (hop: PluginHop, item: Pick<SignInItem, 'plugin' | 'id'>) =>
  async (value: string): Promise<IdentitySaved> => {
    const body = JSON.stringify({ value });
    const saved = parsed(
      await ask(hop, { method: 'POST', path: routeOf(item, 'session'), body }),
      PluginSignInSavedSchema,
    );
    if (!saved.ok) {
      return { kind: 'not-known' };
    }
    return saved.value.ok ? { kind: 'saved' } : { kind: 'refused', why: saved.value.why };
  };

type Prepared = { readonly proxyPort: number; readonly account: string };

/** R41: the plugin's `prepare`: the proxy and the account, or why not now. */
const prepareOf = async (
  hop: PluginHop,
  item: Pick<SignInItem, 'plugin' | 'id'>,
): Promise<Result<Prepared, string>> => {
  const prepared = parsed(
    await ask(hop, { method: 'POST', path: routeOf(item, 'prepare'), body: '{}' }),
    PluginSignInPreparedSchema,
  );
  if (!prepared.ok) {
    return prepared;
  }
  const { value } = prepared;
  return value.ok
    ? { ok: true, value: { proxyPort: value.proxyPort, account: value.account } }
    : { ok: false, error: value.why };
};

/**
 * D-S48-27: `prepare` asked again while the window is open: null while it answers ok, else its why.
 * @public the e2e harness re-checks as main does.
 */
export const recheckThrough =
  (hop: PluginHop, item: Pick<SignInItem, 'plugin' | 'id'>) => async (): Promise<string | null> => {
    const prepared = await prepareOf(hop, item);
    return prepared.ok ? null : prepared.error;
  };

export type IdentitySignInDeps = {
  readonly hop: PluginHop;
  readonly build: (deps: TradeLoginDeps) => TradeLogin;
  /** Home's window deps but its partition, identity and saved signal. */
  readonly base: Omit<TradeLoginDeps, 'partition' | 'identity' | 'saved'>;
  /** The tray's items, set when the list changed. */
  readonly setItems: (items: readonly SignInItem[]) => void;
};

export type IdentitySignIn = {
  /** R40: reads the list again; the tray is told only of a change. */
  readonly refresh: () => Promise<void>;
  readonly items: () => readonly SignInItem[];
  /** R41, R58: the tray item's click. */
  readonly open: (item: SignInItem) => void;
  /** R43: a `plugin.<name>.sign-in` frame's data. */
  readonly asked: (plugin: string, data: unknown) => void;
  /** R40, R43: the list read now and at each hello, and each listed plugin's ask heard. */
  readonly listen: (bus: SignInBus) => void;
  readonly destroy: () => void;
};

/** The members of main's bus the sign-in listens on. */
type SignInBus = Pick<DaemonBus, 'onReady' | 'onTelemetry'>;

/** R43: the kind of the frame that asks a plugin's window. */
export const signInKind = (plugin: string): string => `plugin.${plugin}.${SIGN_IN_ASK}`;

type Windows = Pick<IdentitySignIn, 'open' | 'destroy'>;

/**
 * R41, R58: `prepare` at each ask, then one window per identity, an open one shown; a refusal closes it. An ask while
 * `prepare` runs is dropped.
 */
const windowsOf = (deps: IdentitySignInDeps): Windows => {
  const windows = new Map<string, TradeLogin>();
  const preparing = new Set<string>();
  const say = (item: SignInItem, why: string): void => {
    deps.base.log(`sign-in: ${item.plugin} did not open a window`);
    deps.base.notice(`Sign in: ${item.title} did not open: ${why}`);
  };
  const openWindow = (item: SignInItem, key: string, prepared: Prepared): void => {
    windows.get(key)?.destroy();
    const login = deps.build({
      ...deps.base,
      partition: signInPartition(item),
      identity: {
        ...prepared,
        title: item.title,
        save: saveThrough(deps.hop, item),
        recheck: recheckThrough(deps.hop, item),
      },
      saved: () => {
        deps.base.log(`sign-in: ${item.plugin} stored the session`);
      },
    });
    windows.set(key, login);
    login.open();
  };
  const open = (item: SignInItem): void => {
    const key = signInPartition(item);
    if (preparing.has(key)) {
      return;
    }
    preparing.add(key);
    prepareOf(deps.hop, item)
      .then((prepared) => {
        const there = windows.get(key);
        if (!prepared.ok) {
          there?.destroy();
          say(item, prepared.error);
        } else if (there?.shown() === true) {
          there.open();
        } else {
          openWindow(item, key, prepared.value);
        }
      })
      .catch(() => {
        say(item, 'the check failed');
      })
      .finally(() => {
        preparing.delete(key);
      });
  };
  return {
    open,
    destroy: () => {
      for (const login of windows.values()) {
        login.destroy();
      }
      windows.clear();
    },
  };
};

export const createIdentitySignIn = (deps: IdentitySignInDeps): IdentitySignIn => {
  const state: { items: readonly SignInItem[]; shown: string; bus: SignInBus | null } = {
    ...{ items: [], shown: '' },
    bus: null,
  };
  const heard = new Set<string>();
  const { open, destroy } = windowsOf(deps);
  const asked = (plugin: string, data: unknown): void => {
    const wanted = PluginSignInAskSchema.safeParse(data);
    const item = wanted.success
      ? state.items.find((one) => one.plugin === plugin && one.id === wanted.data.identity)
      : undefined;
    if (item !== undefined) {
      open(item);
    }
  };
  // R43: one listener per plugin that offers a sign-in; a plugin gone later finds no item.
  const hear = (): void => {
    for (const { plugin } of state.items) {
      if (state.bus !== null && !heard.has(plugin)) {
        heard.add(plugin);
        state.bus.onTelemetry(signInKind(plugin), (data) => {
          asked(plugin, data);
        });
      }
    }
  };
  const refresh = async (): Promise<void> => {
    const items = await listSignIns(deps.hop);
    state.items = items;
    hear();
    const shown = JSON.stringify(items);
    if (shown !== state.shown) {
      state.shown = shown;
      deps.setItems(items);
    }
  };
  const again = (): void => {
    refresh().catch(() => {
      deps.base.log('sign-in: the list of identities was not read');
    });
  };
  return {
    refresh,
    items: () => state.items,
    open,
    asked,
    listen: (bus) => {
      state.bus = bus;
      bus.onReady(again);
      again();
    },
    destroy,
  };
};
