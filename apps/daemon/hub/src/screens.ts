// SCREENS (S14 HS2, E2): one line per Hub screen id, `'<id>': () => import('./screens/<id>/<Name>Screen.vue'),`. The line order is the nav order inside a section (D-S14-7). Each id must be one a module registers (the hub e2e contract check). Empty until S15a-d add their screens.
import type { Component } from 'vue';

// HS2's quoted `'<id>': () => import(` line form, which the hub e2e reads by text: prettier would unquote the keys, promise-function-async would add `async`.
// lift-verified 2026-11-01 promise-function-async fires on each line without it.
/* eslint-disable @typescript-eslint/promise-function-async -- HS2's line form, read by text in the hub e2e */
// prettier-ignore
export const SCREENS: Readonly<Record<string, () => Promise<Component>>> = Object.freeze({
  'status': () => import('./screens/status/StatusScreen.vue'),
  'logs': () => import('./screens/logs/LogsScreen.vue'),
  'budget': () => import('./screens/budget/BudgetScreen.vue'),
  'jobs': () => import('./screens/jobs/JobsScreen.vue'),
  'about': () => import('./screens/about/AboutScreen.vue'),
  'stash': () => import('./screens/stash/StashScreen.vue'),
  'snapshots': () => import('./screens/snapshots/SnapshotsScreen.vue'),
  // lift-verified 2026-11-01 naming-convention fires on this key without it.
  // eslint-disable-next-line @typescript-eslint/naming-convention -- a Hub screen id is kebab-case (HS1) and the key is the id
  'my-market': () => import('./screens/my-market/MyMarketScreen.vue'),
  'sales': () => import('./screens/sales/SalesScreen.vue'),
  'economy': () => import('./screens/economy/EconomyScreen.vue'),
  'item': () => import('./screens/item/ItemScreen.vue'),
  'dust': () => import('./screens/dust/DustScreen.vue'),
  'meta': () => import('./screens/meta/MetaScreen.vue'),
  'plugins': () => import('./screens/plugins/PluginsScreen.vue'),
});
/* eslint-enable @typescript-eslint/promise-function-async -- the lines above only */
