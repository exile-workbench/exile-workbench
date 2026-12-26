// PoE1's quick price settings (S24 R6, R11): the quick key and its default stay in the mount, here. APT and EE2 share the
// widget model (EE2 forked APT), so the widget's type, the two members' defaults (CapsLock, auto-copy on), the key's
// copy-item action, the every-load upgrade and the registration are the PoE2 mount's own functions. Exports poe1Quick.
import {
  QUICK_DEFAULTS,
  QUICK_TYPE,
  quickAction,
  quickWidget,
  upgradeQuick,
} from '../poe2-panel/quick/quick-config.ts';
import { screenAction, screenKeyLabel } from '../poe2-panel/quick/screen-key.ts';

/** What apt/0008 reads: the quick widget's type, the price-check widget's members, the two keys, the upgrade and the registration. */
export const poe1Quick = {
  type: QUICK_TYPE,
  defaults: QUICK_DEFAULTS,
  action: quickAction,
  upgrade: upgradeQuick,
  widget: quickWidget,
  /** S39 R1: the screen price key's action and its row's name in the key settings. */
  screenAction,
  screenLabel: screenKeyLabel,
} as const;
