// The door to the build sites (S43 R15, R19, R20, R21): a link in, the build's code or a named refusal out; one request a host at a time, the starts 2 s apart, none inside a site's wait.
import type { Game, Result } from '@exile-workbench/contracts';
import { withDeadline } from '../agent/deadline.ts';
import { TOO_MANY_REQUESTS } from '../bank/constants.ts';
import type {
  MonotonicClock,
  TransportFailure,
  TransportResponse,
  WallClock,
} from '../bank/types.ts';
import { exactUtf8 } from '../client/record.ts';
import type { BuildSiteLink, LinkRead } from './read-link.ts';
import type { SiteName } from './sites.ts';
import type { Waits } from './waits.ts';

/** The whole call, the wait for its turn included. */
const BUILD_SITE_DOOR_MS = 60_000;

/** R21: from the start of one request to a host to the start of the next. */
const BUILD_SITE_GAP_MS = 2000;

// More than this many starts of one host do not fit into the door's time: a later call is refused at once.
const MAX_IN_LINE = BUILD_SITE_DOOR_MS / BUILD_SITE_GAP_MS;

type BuildSiteAnswer = {
  readonly ok: true;
  readonly site: SiteName;
  /** The game of the build itself, by its root element. */
  readonly game: Game;
  readonly id: string;
  /** The export code or the XML, as the site sent it. */
  readonly code: string;
  readonly fetchedAt: string;
  /** R19: the game the link named, only when the build is of the other one. */
  readonly linkGame?: Game;
  /** The game whose address gave it, only for a link with an address per game. */
  readonly askedAs?: Game;
};

type BuildSiteRefusal = {
  readonly ok: false;
  readonly code:
    | 'link-unknown'
    | 'needs-browser'
    | 'not-found'
    | 'site-wait'
    | 'site-down'
    | 'not-a-build'
    | 'off';
  readonly message: string;
  readonly retryAfterS?: number;
};

export type BuildSiteOutcome = BuildSiteAnswer | BuildSiteRefusal;

/** R21: one line per request. An id of several parts can hold its author's name, so only its last part stands here. */
export type BuildSiteArchiveLine = {
  readonly site: SiteName;
  readonly id: string;
  readonly status: number | null;
  readonly bytes: number;
};

type Sent = Result<TransportResponse, TransportFailure>;

export type BuildSiteDoorDeps = {
  readonly readLink: (text: string) => LinkRead;
  /** The transport of this link's host, its redirects held to this link (`sameTarget`). */
  readonly send: (link: BuildSiteLink, signal: AbortSignal) => Promise<Sent>;
  /** S40's reader of a code or an XML: the game of the build, null when the text is none. */
  readonly opens: (text: string) => { readonly game: Game } | null;
  readonly waits: Waits;
  readonly clock: { readonly mono: MonotonicClock; readonly wall: WallClock };
  readonly archive: (line: BuildSiteArchiveLine) => void;
};

export type BuildSiteDoor = (link: string, signal: AbortSignal) => Promise<BuildSiteOutcome>;

const refusal = (
  code: BuildSiteRefusal['code'],
  message: string,
  retryAfterMs?: number,
): BuildSiteRefusal => ({
  ok: false,
  code,
  message,
  ...(retryAfterMs === undefined
    ? {}
    : { retryAfterS: Math.max(1, Math.ceil(retryAfterMs / 1000)) }),
});

const COPY_THE_CODE =
  'Open it in the browser, copy its Path of Building code and give that as `code`.';

const linkRefusal = ({ code, sites }: Extract<LinkRead, { ok: false }>): BuildSiteRefusal =>
  code === 'link-unknown'
    ? refusal(
        code,
        `This is no link to a build site that is read here. Nothing was sent. Read are ${sites.join(', ')}.`,
      )
    : refusal(code, `This page of the site is no single build. Nothing was sent. ${COPY_THE_CODE}`);

const waiting = (host: string, leftMs: number): BuildSiteRefusal =>
  refusal('site-wait', `${host} asked to wait. Until then it is sent nothing.`, leftMs);

const downWords = ({ cause, detail }: TransportFailure): string => {
  switch (cause) {
    case 'network':
      return `the connection broke (${detail})`;
    case 'timeout':
      return 'it gave no whole answer within 30 s';
    case 'too-large':
      return 'its answer is over 5 MB';
    case 'one-sender':
      return `nothing was sent (${detail})`;
    case 'aborted':
    case 'challenge':
    case 'http':
    case 'shape':
      return detail;
  }
};

const isPage = ({ headers }: TransportResponse, text: string): boolean =>
  /^<(?:!doctype html|html|head|body)\b/iu.test(text) ||
  (headers['content-type'] ?? '').trim().toLowerCase().startsWith('text/html');

// What stands in the way before the body is looked at, null for an answer with a body to read.
const statusRefusal = (
  host: string,
  { status, headers }: TransportResponse,
): BuildSiteRefusal | null => {
  if (headers['cf-mitigated'] !== undefined || status === 401 || status === 403) {
    return refusal('needs-browser', `${host} lets only a browser in. ${COPY_THE_CODE}`);
  }
  if (status === 404 || status === 410) {
    return refusal('not-found', `${host} has no build under this link.`);
  }
  return status >= 200 && status < 300
    ? null
    : refusal('site-down', `${host} gave no build: it answered status ${String(status)}.`);
};

type Queue = { tail: Promise<void>; startedAt: number | null; inLine: number };

/** One request of a host at a time, in the order they came. A call that ended before its turn sends nothing. */
const createTurns = (
  clock: MonotonicClock,
): ((host: string, signal: AbortSignal, job: Job) => Promise<BuildSiteOutcome>) => {
  const queues = new Map<string, Queue>();
  const queueOf = (host: string): Queue => {
    const queue = queues.get(host) ?? { tail: Promise.resolve(), startedAt: null, inLine: 0 };
    queues.set(host, queue);
    return queue;
  };
  // Ends with the gap since the last start, or with the call.
  const gap = async (queue: Queue, gone: Promise<void>): Promise<void> => {
    const left = queue.startedAt === null ? 0 : queue.startedAt + BUILD_SITE_GAP_MS - clock.now();
    if (left > 0) {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      const cancel = clock.setTimer(left, () => {
        resolve(undefined);
      });
      await Promise.race([promise, gone]);
      cancel();
    }
  };
  return async (host, signal, job) => {
    const queue = queueOf(host);
    if (queue.inLine >= MAX_IN_LINE) {
      return refusal(
        'site-wait',
        `${String(MAX_IN_LINE)} links of ${host} are in line already. Nothing was sent.`,
        BUILD_SITE_DOOR_MS,
      );
    }
    const before = queue.tail;
    const { promise: done, resolve: leave } = Promise.withResolvers<undefined>();
    // A call that ends early leaves its place, the one behind it still waits for the one before.
    queue.tail = before.then(async () => {
      await done;
    });
    queue.inLine += 1;
    const gone = new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => {
        resolve();
      });
    });
    try {
      await Promise.race([before, gone]);
      const refused = job.refusedNow();
      if (refused !== null) {
        return refused;
      }
      await gap(queue, gone);
      if (signal.aborted) {
        return ENDED;
      }
      queue.startedAt = clock.now();
      return await job.run();
    } finally {
      queue.inLine -= 1;
      leave(undefined);
    }
  };
};

type Job = {
  /** Asked when the turn comes: the request before may have met a 429. */
  readonly refusedNow: () => BuildSiteRefusal | null;
  readonly run: () => Promise<BuildSiteOutcome>;
};

const ENDED = {
  ok: false,
  code: 'off',
  message: 'The call ended before the site answered: the daemon stops or the caller left.',
} as const satisfies BuildSiteRefusal;

const archived = ({ site, id }: BuildSiteLink, sent: Sent): BuildSiteArchiveLine => ({
  site,
  id: id.slice(id.lastIndexOf('/') + 1),
  status: sent.ok ? sent.value.status : sent.error.status,
  bytes: sent.ok ? sent.value.body.byteLength : (sent.error.bytesRead ?? 0),
});

// One request and what its answer is.
const createReader = (
  deps: BuildSiteDoorDeps,
): ((link: BuildSiteLink, signal: AbortSignal) => Promise<BuildSiteOutcome>) => {
  const { waits, clock } = deps;

  const buildOf = (link: BuildSiteLink, response: TransportResponse): BuildSiteOutcome => {
    const text = exactUtf8(response.body)?.trim() ?? '';
    const build = text === '' ? null : deps.opens(text);
    if (build !== null) {
      return {
        ok: true,
        site: link.site,
        game: build.game,
        id: link.id,
        code: text,
        fetchedAt: new Date(clock.wall.now()).toISOString(),
        ...(link.game === null || link.game === build.game ? {} : { linkGame: link.game }),
        ...(link.askedAs === null ? {} : { askedAs: link.askedAs }),
      };
    }
    return isPage(response, text)
      ? refusal('needs-browser', `${link.host} answered a web page, no build. ${COPY_THE_CODE}`)
      : refusal('not-a-build', `What ${link.host} answered is no build of Path of Building.`);
  };

  const tooMany = async (host: string, headers: TransportResponse['headers']) => {
    const { waitMs, isStored } = await waits.start(host, headers);
    const note = isStored
      ? ''
      : ' The wait could not be stored: a restart of the daemon forgets it.';
    const answer = waiting(host, waitMs);
    return { ...answer, message: `${answer.message}${note}` };
  };

  return async (link, signal) => {
    const sent = await deps.send(link, signal);
    deps.archive(archived(link, sent));
    // Also behind a body that broke off or was too large: the wait is the site's, whatever came with it.
    const { status, headers } = sent.ok ? sent.value : sent.error;
    if (status === TOO_MANY_REQUESTS) {
      return await tooMany(link.host, headers ?? {});
    }
    if (sent.ok) {
      return statusRefusal(link.host, sent.value) ?? buildOf(link, sent.value);
    }
    const { cause, retryAfterMs } = sent.error;
    return cause === 'aborted'
      ? ENDED
      : refusal(
          'site-down',
          `${link.host} gave no build: ${downWords(sent.error)}.`,
          retryAfterMs ?? undefined,
        );
  };
};

export const createBuildSiteDoor = (deps: BuildSiteDoorDeps): BuildSiteDoor => {
  const { waits, clock } = deps;
  const inTurn = createTurns(clock.mono);
  const read = createReader(deps);

  return async (text, signal) => {
    const found = deps.readLink(text);
    if (!found.ok) {
      return linkRefusal(found);
    }
    if (signal.aborted) {
      return ENDED;
    }
    const { link, others } = found;
    const ask = async (one: BuildSiteLink, inner: AbortSignal): Promise<BuildSiteOutcome> =>
      await inTurn(one.host, inner, {
        refusedNow: () => {
          const left = waits.leftMs(one.host);
          return left > 0 ? waiting(one.host, left) : null;
        },
        run: async () => await read(one, inner),
      });
    const outcome = await withDeadline<BuildSiteOutcome>({
      monotonic: clock.mono.now,
      setTimer: clock.mono.setTimer,
      ms: BUILD_SITE_DOOR_MS,
      path: 'build-site',
      caller: signal,
      run: async (inner) => {
        let last = await ask(link, inner);
        for (const other of others) {
          if (last.ok || last.code !== 'not-found') {
            break;
          }
          last = await ask(other, inner);
        }
        return last;
      },
    });
    return 'failure' in outcome
      ? refusal(
          'site-down',
          `${link.host} gave no build within 60 s, the wait for its turn included.`,
        )
      : outcome;
  };
};
