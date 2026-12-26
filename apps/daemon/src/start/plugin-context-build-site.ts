// `ctx.buildSite` of the plugin context (S48 R39): a build link asked at the daemon's one link door, every failure a refusal with its reason, the switch-off included.
import type { Peers } from '../define-module.ts';
import type { PluginBuildSite } from '@exile-workbench/plugin-api';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { At, Guard } from './plugin-context-guard.ts';

export type LinkDoor = NonNullable<Peers['agentDoors']>['buildSite'];

type LinkParts = {
  readonly buildSite: () => LinkDoor | null;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

const refusal = (code: 'off' | 'link-unknown', message: string): PluginBuildSite => ({
  ok: false,
  code,
  message,
});

/** R39: the door holds 30 links of a host for all its callers, so no plugin fills it. */
const MAX_WAITING = 2;
const TOO_MANY = {
  ok: false,
  code: 'site-wait',
  message: `${String(MAX_WAITING)} links of this plugin wait already. Nothing was sent.`,
  // The bound of one link at the door: by then one of the two was answered.
  retryAfterS: 60,
} as const satisfies PluginBuildSite;

export const buildSiteOf = ({ buildSite, logger }: LinkParts, guard: Guard, at: At) => {
  let waiting = 0;
  return async (link: string): Promise<PluginBuildSite> => {
    if (!guard.state.on) {
      return refusal('off', guard.refuse().message);
    }
    if (guard.state.failed) {
      return refusal('off', 'the plugin failed or is off');
    }
    // A plugin is plain JS: its link is checked like every input.
    const asked = z.string().safeParse(link);
    const door = buildSite();
    if (!asked.success) {
      return refusal('link-unknown', 'the link is not a text');
    }
    if (door === null) {
      return refusal(
        'off',
        'build links are off: the part of the daemon that asks the sites is off',
      );
    }
    if (waiting >= MAX_WAITING) {
      return TOO_MANY;
    }
    waiting += 1;
    try {
      // The switch-off and a failure withdraw it, as they do a grant still queued.
      return await door({ link: asked.data }, guard.ending.signal);
    } catch (error) {
      logger.warn({ ...at, err: error }, 'plugin.build-site-failed');
      return refusal('off', 'the link could not be asked, the daemon logged why');
    } finally {
      waiting -= 1;
    }
  };
};
