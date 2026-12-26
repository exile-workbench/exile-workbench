// @layer module. S48 R11, R15: /status carries the plugins' counts from the daemon view, never a plugin's name, and no localModules member.
import type { Status } from '@exile-workbench/contracts';
import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DaemonView } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { buildStatus } from './build-status.ts';
import { statusModule } from './index.ts';
import { contextOver, getStatus, m1 } from './status.testkit.ts';

const viewWith = (plugins: DaemonView['plugins']) => (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 17_861,
  uptimeMs: 0,
  ready: true,
  store: null,
  ...(plugins === undefined ? {} : { plugins }),
  modules: [],
});

const statusOver = async (plugins: DaemonView['plugins']): Promise<Status> => {
  const app = useZodProvider(fastify());
  await statusModule.start(contextOver(app, viewWith(plugins)), {});
  const { status } = await getStatus(app);
  await app.close();
  return status;
};

describe('status plugins', () => {
  it('a view with one ready plugin of two identities answers ready 1 failed 0 off 0 identities 2 and the body holds no plugin name nor localModules, a view of no plugin answers all zero, and a view without the member leaves it out', async () => {
    const one = await statusOver({ ready: 1, failed: 0, off: 0, identities: 2 });
    const none = await statusOver({ ready: 0, failed: 0, off: 0, identities: 0 });
    const without = await statusOver(undefined);

    expect(one.plugins).toEqual({ ready: 1, failed: 0, off: 0, identities: 2 });
    expect(JSON.stringify(one)).not.toContain('fixture-plugin');
    expect(Object.hasOwn(one, 'localModules')).toBe(false);
    expect(none.plugins).toEqual({ ready: 0, failed: 0, off: 0, identities: 0 });
    expect(Object.hasOwn(without, 'plugins')).toBe(false);
  });

  it('a throwing read answers all zero and fails the status row', () => {
    const fixture = m1();
    const status = buildStatus({
      daemon: () => fixture,
      config: () => fixture.config,
      session: () => fixture.session,
      store: () => fixture.store,
      plugins: () => {
        throw new Error('view broke');
      },
      bank: () => fixture.budget,
      modules: () => [],
      workers: () => fixture.workers,
      game: () => fixture.game,
      violations: () => fixture.contracts.violations,
    });
    expect(status.plugins).toEqual({ ready: 0, failed: 0, off: 0, identities: 0 });
    expect(status.modules).toEqual([{ name: 'status', state: 'failed', error: 'view broke' }]);
  });
});
