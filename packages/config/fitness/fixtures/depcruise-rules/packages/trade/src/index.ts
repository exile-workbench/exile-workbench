// Planted: domain-packages-not-store and packages-not-apps.
import { outside } from '../../../apps/daemon/src/outside.ts';
import { store } from '../../store/src/index.ts';

export const trade = `${store}${String(outside)}`;
