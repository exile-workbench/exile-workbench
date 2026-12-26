// S43 R15, R18 to R22: the build-site door of `packages/trade` over the module's context: the transport of a link, the
// waits in the daemon's meta store, the build reader of `packages/pob` and the archive line. The module makes one, so every
// way to it waits in one line of a host.
import { opens } from '@exile-workbench/pob';
import {
  agentLine,
  createBuildSiteDoor,
  createWaits,
  readLink,
  sameTarget,
  type BuildSiteDoor,
  type BuildSiteOutcome,
} from '@exile-workbench/trade';
import type { BaseContext } from '../../define-module.ts';
import type { AgentRouteParts } from './plugin.ts';

const NO_CONTACT = {
  ok: false,
  code: 'off',
  message:
    'Build links are off: the daemon sends nothing out before the `contact` of its trade settings is an e-mail address. Nothing was sent. The user sets it and restarts the daemon. No build site gets the address.',
} as const satisfies BuildSiteOutcome;

export const buildSiteDoorOf = (
  ctx: Pick<BaseContext, 'trade' | 'store' | 'clock'>,
  archive: AgentRouteParts['archive'],
): BuildSiteDoor => {
  const transportOf = ctx.trade.buildSite ?? null;
  if (transportOf === null) {
    return async () => Promise.resolve(NO_CONTACT);
  }
  const { monoMs, setTimer, nowMs } = ctx.clock;
  const clock = { mono: { now: monoMs, setTimer }, wall: { now: nowMs } } as const;
  return createBuildSiteDoor({
    readLink,
    send: async (link, signal) =>
      transportOf(link.host, (location) => sameTarget(link, location)).send(
        { method: 'GET', path: link.path, body: null },
        signal,
      ),
    opens,
    waits: createWaits({ meta: ctx.store.meta, clock }),
    clock,
    archive: ({ site, id, status, bytes }) => {
      archive(
        agentLine({
          door: 'build-site',
          // A link may name no game: every line goes to the PoE2 store, the one that is always open.
          game: 'poe2',
          request: { site, id },
          status,
          answer: { bytes },
          spend: null,
          ts: nowMs(),
          ms: null,
        }),
      );
    },
  });
};
