// A plugin for tests (S48, S27's transports): its case is the fixture.json beside it, and it logs its start and stop through its host.
import fixture from './fixture.json' with { type: 'json' };

/** @type {NonNullable<import('@exile-workbench/plugin-api').PluginDefinition<unknown>['transports']>} */
const start = async (host) => {
  host.log.info({ event: 'start' });
  return Promise.resolve({
    transports: fixture.identities.map(({ id, account }) => ({
      identity: { id, account, exit: 'proxied' },
      send: async () => Promise.reject(new Error('the fixture sends nothing')),
    })),
    policy: () => (fixture.policy === 'allow' ? 'allow' : 'refuse'),
    stop: async () => {
      host.log.info({ event: 'stop' });
      return Promise.resolve();
    },
  });
};

// eslint-disable-next-line no-restricted-exports -- S48 D-S48-1: a plugin is its entry's default export
export default { name: fixture.name, transports: start };
