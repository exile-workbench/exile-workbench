// GET /trade2/account (S16 R24): the session's account from GGG's /my-account page, read once per daemon run through the trade client and the bank. Token required (the root guard).
import {
  ApiErrorSchema,
  TradeAccountAnswerSchema,
  type TradeAccountAnswer,
} from '@exile-workbench/contracts';
import { accountOf } from '@exile-workbench/contracts/account-page';
import type { ClientError, Trade2Client } from '@exile-workbench/trade';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyBaseLogger, FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';

const ROUTE = '/trade2/account';
const ORIGIN = 'overlay-first-start';

export type AccountRouteDeps = {
  /** Read at each request: absent = the trade module built no client (no contact, no session store). */
  readonly client: () => Pick<Trade2Client, 'account'> | undefined;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

/** A bank refusal answers as GET /trade2/data/leagues answers one (S6 R24's table): GGG's error shape. */
const RefusalBody = z.strictObject({
  error: z.strictObject({ code: z.number().int(), message: z.string() }),
});

type BankRefusal = {
  readonly status: 429 | 503;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: z.infer<typeof RefusalBody>;
};

// No retryAfter = no header, as the proxy's table answers.
const retryAfter = (ms: number | null): Readonly<Record<string, string>> =>
  ms === null ? {} : { 'retry-after': String(Math.ceil(ms / 1000)) };

/** The bank's own refusals (budget, stopped); every other failure is an unknown account. */
const bankRefusal = (error: ClientError): BankRefusal | null => {
  if (error.kind !== 'refused') {
    return null;
  }
  if (error.reason === 'budget') {
    const body = { error: { code: 3, message: error.detail } };
    return { status: 429, headers: retryAfter(error.retryAfterMs), body };
  }
  return error.reason === 'stopped'
    ? { status: 503, headers: {}, body: { error: { code: 1, message: 'service stopping' } } }
    : null;
};

/** The cause the log line names: the error's kind and reason or status, never the cookie or the page. */
const causeOf = (error: ClientError): string => {
  switch (error.kind) {
    case 'refused':
      return `refused ${error.reason}`;
    case 'transport':
      return error.status === null ? `transport ${error.cause}` : `HTTP ${String(error.status)}`;
    case 'trade-error':
      return `trade error ${String(error.status)}`;
  }
};

type AccountRead = (signal: AbortSignal) => Promise<TradeAccountAnswer | BankRefusal>;

/** GGG's page read once: the account it names, a bank refusal, or the cause no account is known. */
const fetchAccount = async (
  deps: AccountRouteDeps,
  signal: AbortSignal,
): Promise<{ readonly account: string } | BankRefusal | { readonly cause: string }> => {
  const client = deps.client();
  if (client === undefined) {
    return { cause: 'no trade client' };
  }
  const page = await client.account({ priority: 'agent', origin: ORIGIN, signal });
  if (!page.ok) {
    return bankRefusal(page.error) ?? { cause: causeOf(page.error) };
  }
  const account = accountOf(page.value);
  return account === null ? { cause: 'no view-profile link of the form' } : { account };
};

/** One read per call: the held account, else GGG's page, a null account logging one line with its cause. */
const accountReader = (deps: AccountRouteDeps): AccountRead => {
  // R24: the first success is held for the run, so a second call sends nothing.
  const held: { account: string | null } = { account: null };
  return async (signal) => {
    if (held.account !== null) {
      return { ok: true, account: held.account };
    }
    const read = await fetchAccount(deps, signal);
    if ('status' in read) {
      return read;
    }
    if ('cause' in read) {
      deps.logger.warn({ cause: read.cause }, 'trade.account-unknown');
      return { ok: true, account: null };
    }
    held.account = read.account;
    return { ok: true, account: read.account };
  };
};

const routes =
  (deps: AccountRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const read = accountReader(deps);
    instance.withTypeProvider<ZodTypeProvider>().get(
      ROUTE,
      {
        schema: {
          response: {
            ...GUARD_REPLIES,
            200: TradeAccountAnswerSchema,
            429: RefusalBody,
            500: ApiErrorSchema,
            503: RefusalBody,
          },
        },
      },
      async (request, reply) => {
        const controller = new AbortController();
        request.raw.once('close', () => {
          if (!reply.raw.writableFinished) {
            controller.abort();
          }
        });
        const answer = await read(controller.signal);
        return 'status' in answer
          ? reply.code(answer.status).headers(answer.headers).send(answer.body)
          : answer;
      },
    );
    done();
  };

/** Registers GET /trade2/account in its own scope. Await it before the server listens. */
export const registerAccountRoute = async (
  app: FastifyInstance,
  deps: AccountRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
