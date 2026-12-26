// The Configure page's entry (S16 R16, S14 HS7): the token is read before anything mounts, HUB_DEPS is the page's own reads and bus, then LauncherApp mounts on #app.
import { createApp } from 'vue';
import { nowMs } from '../adapters/clock.ts';
import { hubFetch, hubRead } from '../shell/api.ts';
import { pageBus } from '../shell/bus.ts';
import { HUB_DEPS } from '../shell/deps.ts';
import { readToken } from '../shell/token.ts';
import LauncherApp from './LauncherApp.vue';
import '../styles.css';

readToken(document);
const bus = pageBus();
createApp(LauncherApp, { nowMs })
  .provide(HUB_DEPS, { read: hubRead, fetch: hubFetch, on: bus.on, onResync: bus.onResync })
  .mount('#app');
bus.start();
