// S32 R2, AC1 and S33 R19 (the pobb.in host and content script, the poe.ninja PoE1 economy content script and no poe.ninja host): the built manifest.json exactly, R2's members plus what WXT always writes (`version` from the root package.json, S38 R4, the action's `default_title` from `name`); the key comes from contracts (R4). Exports EXPECTED_MANIFEST.
import { EXTENSION_KEY } from '@exile-workbench/contracts/browser-ext';
import product from '../../../package.json' with { type: 'json' };
import { TRADE_SITE_ORIGIN as TRADE } from '../src/worker/family.ts';

export const EXPECTED_MANIFEST = {
  manifest_version: 3,
  name: 'Exile Workbench',
  version: product.version,
  minimum_chrome_version: '120',
  key: EXTENSION_KEY,
  permissions: ['storage', 'webRequest'],
  host_permissions: [
    `${TRADE}/api/trade/*`,
    `${TRADE}/api/trade2/*`,
    `${TRADE}/api/leagues*`,
    `${TRADE}/trade/*`,
    `${TRADE}/trade2/*`,
    'https://pobb.in/*',
    'http://127.0.0.1/*',
  ],
  externally_connectable: { matches: ['http://127.0.0.1/*', 'http://localhost/*'] },
  background: { service_worker: 'background.js' },
  action: { default_title: 'Exile Workbench', default_popup: 'popup.html' },
  content_scripts: [
    {
      matches: ['https://poe.ninja/poe1/economy/*'],
      run_at: 'document_idle',
      js: ['content-scripts/ninja.js'],
    },
    {
      matches: ['https://pobb.in/*'],
      run_at: 'document_idle',
      js: ['content-scripts/pobbin.js'],
    },
    {
      matches: [`${TRADE}/trade/*`, `${TRADE}/trade2/*`],
      run_at: 'document_idle',
      js: ['content-scripts/trade.js'],
    },
  ],
} as const;
