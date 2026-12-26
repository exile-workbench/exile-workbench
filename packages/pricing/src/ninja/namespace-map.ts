// ee2NamespaceMap (S17 R18): EE2's `namespaceMap.json`, the one table that names each blob block's namespace, whether it
// is an exchange block, and its poe.ninja link segment. The page keeps a block only when its type is listed (`EP:471-522`).
import { NINJA_TYPES, type NinjaType } from '@exile-workbench/contracts';

type Entry = {
  readonly ns: 'ITEM' | 'GEM' | 'UNIQUE';
  readonly cx: boolean;
  readonly url: string;
};

/** The old service's table (`PX:39-64`). Verisium's `url` is [UNVERIFIED], and so are Forgemarks' and UniqueTablets': a wrong one is a dead link, never a wrong price. */
const ENTRIES: Readonly<Record<NinjaType, Entry>> = {
  Currency: { ns: 'ITEM', cx: true, url: 'currency' },
  Fragments: { ns: 'ITEM', cx: true, url: 'fragments' },
  Abyss: { ns: 'ITEM', cx: true, url: 'abyssal-bones' },
  UncutGems: { ns: 'ITEM', cx: true, url: 'uncut-gems' },
  LineageSupportGems: { ns: 'GEM', cx: true, url: 'lineage-support-gems' },
  Essences: { ns: 'ITEM', cx: true, url: 'essences' },
  SoulCores: { ns: 'ITEM', cx: true, url: 'soul-cores' },
  Idols: { ns: 'ITEM', cx: true, url: 'idols' },
  Runes: { ns: 'ITEM', cx: true, url: 'runes' },
  Ritual: { ns: 'ITEM', cx: true, url: 'omens' },
  Expedition: { ns: 'ITEM', cx: true, url: 'expedition' },
  Delirium: { ns: 'ITEM', cx: true, url: 'liquid-emotions' },
  Breach: { ns: 'ITEM', cx: true, url: 'breach-catalyst' },
  Verisium: { ns: 'ITEM', cx: true, url: 'verisium' },
  Forgemarks: { ns: 'ITEM', cx: true, url: 'forgemarks' },
  UniqueWeapons: { ns: 'UNIQUE', cx: false, url: 'unique-weapons' },
  UniqueArmours: { ns: 'UNIQUE', cx: false, url: 'unique-armours' },
  UniqueAccessories: { ns: 'UNIQUE', cx: false, url: 'unique-accessories' },
  UniqueFlasks: { ns: 'UNIQUE', cx: false, url: 'unique-flasks' },
  UniqueCharms: { ns: 'UNIQUE', cx: false, url: 'unique-charms' },
  UniqueJewels: { ns: 'UNIQUE', cx: false, url: 'unique-jewels' },
  UniqueSanctumRelics: { ns: 'UNIQUE', cx: false, url: 'unique-relics' },
  UniqueTablets: { ns: 'UNIQUE', cx: false, url: 'unique-tablets' },
} as const;

/** The constant text, compact, one entry per type of NINJA_TYPES in order, members `ns`, `cx`, `url`, `type`. */
export const ee2NamespaceMap = (): string => {
  const map = NINJA_TYPES.map((type) => ({ ...ENTRIES[type], type }));
  return JSON.stringify({ schemaVersion: 1, map });
};
