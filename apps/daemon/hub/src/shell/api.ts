// The Hub page's reads (S14 HS8, R20, R31): hubFetch sends with the token and answers HubAnswer, hubRead parses the answer by its contracts schema. Factory: createHubApi(deps) takes fetch, the timer and the token; the free functions are the page's client.
import { ApiErrorSchema, parseJsonText, type ApiError } from '@exile-workbench/contracts';
import type { MarketRead } from '@exile-workbench/contracts/my-market-load';
import { ref } from 'vue';
import { z } from 'zod';
import { readToken } from './token.ts';

export type HubAnswer =
  | { readonly kind: 'ok'; readonly status: number; readonly body: unknown }
  | {
      readonly kind: 'refused';
      readonly status: number;
      readonly error: ApiError | null;
      /** A `{ ok: false, rule }` refusal's rule (S3 R27's session route), when the body is one. */
      readonly rule?: string;
    }
  | { readonly kind: 'down'; readonly cause: string };

/** The one read type the shared My market loader takes too (S15b R27). */
export type HubRead<T> = MarketRead<T>;

export type HubInit = { readonly method?: 'GET' | 'POST' | 'PUT'; readonly body?: unknown };

export type HubApiDeps = {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly token: () => string | null;
  readonly setTimer: (run: () => void, ms: number) => number;
  readonly clearTimer: (id: number) => void;
  /** Called on every 401: the page's token is stale. */
  readonly onStale: () => void;
};

const DEADLINE_MS = 10000;

/** The shell's banner state: set by a 401 on any read (R20). */
export const staleToken = ref(false);
export const STALE_TEXT = "the page's token is stale: reload the page";

type Exchange =
  | { readonly kind: 'answer'; readonly status: number; readonly text: string }
  | { readonly kind: 'down'; readonly cause: string };

const isError = (value: unknown): value is Error => value instanceof Error;

// A failed fetch is the daemon down, with the failure's message as the cause.
const downOf = (error: unknown): Exchange => ({
  kind: 'down',
  cause: isError(error) ? error.message : String(error),
});

// The one request path: same-origin paths only, the token and accept headers, a JSON body when given, a 10000 ms deadline.
const exchange = async (deps: HubApiDeps, path: string, init: HubInit): Promise<Exchange> => {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error(`hubFetch takes a same-origin path starting with one /, got ${path}`);
  }
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = deps.token();
  if (token !== null) {
    headers['x-apt-token'] = token;
  }
  const hasBody = Object.hasOwn(init, 'body');
  if (hasBody) {
    headers['content-type'] = 'application/json';
  }
  const controller = new AbortController();
  const request: RequestInit = {
    method: init.method ?? 'GET',
    headers,
    signal: controller.signal,
    ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
  };
  const timer = { id: 0 };
  const deadline = new Promise<Exchange>((resolve) => {
    timer.id = deps.setTimer(() => {
      controller.abort();
      resolve({ kind: 'down', cause: `no answer in ${String(DEADLINE_MS)} ms` });
    }, DEADLINE_MS);
  });
  const answer = (async (): Promise<Exchange> => {
    try {
      const response = await deps.fetch(path, request);
      const text = await response.text();
      if (response.status === 401) {
        deps.onStale();
      }
      return { kind: 'answer', status: response.status, text };
    } catch (error) {
      return downOf(error);
    }
  })();
  try {
    return await Promise.race([answer, deadline]);
  } finally {
    deps.clearTimer(timer.id);
  }
};

const ok = (status: number): boolean => status >= 200 && status < 300;

type Refused = Extract<HubAnswer, { kind: 'refused' }>;

const RuleRefusalSchema = z.looseObject({ ok: z.literal(false), rule: z.string() });

const refusal = (status: number, text: string): Refused => {
  const parsed = parseJsonText(text);
  const error = parsed.ok ? ApiErrorSchema.safeParse(parsed.value) : null;
  const ruled = parsed.ok ? RuleRefusalSchema.safeParse(parsed.value) : null;
  return {
    kind: 'refused',
    status,
    error: error?.success === true ? error.data : null,
    ...(ruled?.success === true ? { rule: ruled.data.rule } : {}),
  };
};

/** An answered read checked by its schema: a value it refuses is `unparsed` with the first issue's path and message. */
export const parseRead = <T>(read: HubRead<unknown>, schema: z.ZodType<T>): HubRead<T> => {
  if (read.kind !== 'ok') {
    return read;
  }
  const checked = schema.safeParse(read.value);
  if (checked.success) {
    return { kind: 'ok', status: read.status, value: checked.data };
  }
  const issue = checked.error.issues[0];
  const where = issue === undefined || issue.path.length === 0 ? '(root)' : issue.path.join('.');
  return { kind: 'unparsed', detail: `${where}: ${issue?.message ?? 'refused'}` };
};

/** A page client over `deps`: hubFetch answers the raw JSON, hubRead the value its schema accepts. */
export const createHubApi = (
  deps: HubApiDeps,
): {
  hubFetch: (path: string, init?: HubInit) => Promise<HubAnswer>;
  hubRead: <T>(path: string, schema: z.ZodType<T>, init?: HubInit) => Promise<HubRead<T>>;
} => ({
  hubFetch: async (path, init = {}) => {
    const sent = await exchange(deps, path, init);
    if (sent.kind === 'down') {
      return sent;
    }
    if (!ok(sent.status)) {
      return refusal(sent.status, sent.text);
    }
    const parsed = parseJsonText(sent.text);
    return { kind: 'ok', status: sent.status, body: parsed.ok ? parsed.value : sent.text };
  },
  hubRead: async <T>(path: string, schema: z.ZodType<T>, init: HubInit = {}) => {
    const sent = await exchange(deps, path, init);
    if (sent.kind === 'down') {
      return sent;
    }
    if (!ok(sent.status)) {
      return refusal(sent.status, sent.text);
    }
    const parsed = parseJsonText(sent.text);
    if (!parsed.ok) {
      return { kind: 'unparsed', detail: `not JSON: ${parsed.error}` };
    }
    return parseRead({ kind: 'ok', status: sent.status, value: parsed.value }, schema);
  },
});

/** R31's line for a read the daemon did not answer; ReadFailed names what to do about it. */
export const DOWN_TEXT = 'the daemon does not answer';

/** One English line per outcome (R31). */
export const readErrorText = (r: HubRead<unknown>): string => {
  switch (r.kind) {
    case 'ok':
      return '';
    case 'refused':
      return r.error?.message ?? `HTTP ${String(r.status)}`;
    case 'down':
      return DOWN_TEXT;
    case 'unparsed':
      return `the daemon's answer did not parse: ${r.detail}`;
  }
};

// The page's own client: the browser's fetch and timers, the token from the document's meta.
const pageApi = (): ReturnType<typeof createHubApi> =>
  createHubApi({
    fetch: async (url, init) => globalThis.fetch(url, init),
    token: () => readToken(document),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (id) => {
      window.clearTimeout(id);
    },
    onStale: () => {
      staleToken.value = true;
    },
  });

/** The page's hubFetch (HS8): the default `fetch` of HUB_DEPS. */
export const hubFetch = async (path: string, init?: HubInit): Promise<HubAnswer> =>
  pageApi().hubFetch(path, init);

/** The page's hubRead (HS8): the default `read` of HUB_DEPS. */
export const hubRead = async <T>(
  path: string,
  schema: z.ZodType<T>,
  init?: HubInit,
): Promise<HubRead<T>> => pageApi().hubRead(path, schema, init);
