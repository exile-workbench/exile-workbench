// @layer unit. S6 R48, AC48: the ready stash searches join a PoE2 config once, the user's edits, renames and deletions survive a later start, APT's PoE1 config gets none.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { upgradeQuick } from '../quick/quick-config.ts';

type StoredWidget = Record<string, unknown>;
type StoredConfig = { widgets: StoredWidget[] };

/** The widgets that matter of the user's config of 23.12.2026: the price check and EE2's two stash-search presets. */
const ownersConfig = (): StoredConfig => ({
  widgets: [
    { wmId: 1, wmType: 'menu' },
    {
      wmId: 5,
      wmType: 'stash-search',
      wmTitle: 'Map rolling',
      entries: [{ id: 1, name: '', text: '"Increased Pack Size"', hotkey: null }],
    },
    {
      wmId: 6,
      wmType: 'stash-search',
      wmTitle: 'Dump sorting',
      entries: [{ id: 1, name: '', text: 'Currency', hotkey: null }],
    },
    { wmId: 7, wmType: 'price-check', coreCurrency: 'exalted' },
    { wmId: 12, wmType: 'price-suggest-quick' },
  ],
});

/** A start of the overlay: the config read back from its file, then EE2's load with our upgrade. */
const start = (config: StoredConfig): StoredConfig => {
  const read = structuredClone(config);
  upgradeQuick(read);
  return read;
};

const titles = (config: StoredConfig): unknown[] =>
  config.widgets.filter((w) => w['wmType'] === 'stash-search').map((w) => w['wmTitle']);

const widget = (config: StoredConfig, title: string): StoredWidget => {
  const found = config.widgets.find((w) => w['wmTitle'] === title);
  if (found === undefined) {
    throw new Error(`no widget ${title}`);
  }
  return found;
};

const entryNames = (of: StoredWidget): string[] =>
  z
    .array(z.object({ name: z.string() }))
    .parse(of['entries'])
    .map(({ name }) => name);

describe('the offer of the ready stash searches', () => {
  it('adds two hidden widgets with fresh ids and named entries, the two EE2 presets untouched', () => {
    const before = ownersConfig();
    const after = start(before);

    expect(titles(after)).toEqual(['Map rolling', 'Dump sorting', 'Waystones', 'Stash sorting']);
    expect(widget(after, 'Map rolling')).toEqual(widget(before, 'Map rolling'));
    expect(widget(after, 'Dump sorting')).toEqual(widget(before, 'Dump sorting'));
    expect(widget(after, 'Waystones')).toMatchObject({
      wmId: 13,
      wmWants: 'hide',
      wmZorder: null,
      wmFlags: ['invisible-on-blur'],
      enableHotkeys: true,
    });
    expect(widget(after, 'Stash sorting')['wmId']).toBe(14);
    expect(entryNames(widget(after, 'Waystones'))).toEqual([
      'Waystones T15-16',
      'Waystones T11-14',
      'Waystones T1-10',
      'Deadly mods: avoid',
      'No deadly mods',
      'Pack size 20%+',
      'Item rarity 40%+',
      'Monster effectiveness 25%+',
      'Waystone drop chance 90%+',
      'Normal: to craft',
      'Unidentified',
      'Corrupted',
    ]);
    expect(entryNames(widget(after, 'Stash sorting'))).toEqual([
      'Runes',
      'Runes: Greater, Perfect',
      'Runes: Lesser',
      'Soul cores',
      'Idols',
      'Omens',
      'Omens: Sinistral, Dextral',
      'Uncut gems: all',
      'Uncut skill gems',
      'Uncut spirit gems',
      'Uncut support gems',
      'Uncut skill, spirit 19-20',
    ]);
  });

  it('an entry deleted, renamed or edited and a widget renamed stay as the user left them at the next start', () => {
    const edited = start(ownersConfig());
    const waystones = widget(edited, 'Waystones');
    waystones['wmTitle'] = 'My maps';
    waystones['entries'] = [{ id: 2, name: 'Mid maps', text: 'Tier 12', hotkey: 'F2' }];

    expect(start(edited)).toEqual(edited);
  });

  it('a deleted widget does not come back, one of them or both', () => {
    const edited = start(ownersConfig());
    edited.widgets = edited.widgets.filter((w) => w['wmTitle'] !== 'Waystones');
    expect(titles(start(edited))).toEqual(['Map rolling', 'Dump sorting', 'Stash sorting']);

    edited.widgets = edited.widgets.filter((w) => w['wmTitle'] !== 'Stash sorting');
    expect(titles(start(edited))).toEqual(['Map rolling', 'Dump sorting']);
  });

  it("APT's PoE1 config, whose upgrade is the same function, gets no PoE2 search", () => {
    const poe1: StoredConfig = { widgets: [{ wmId: 3, wmType: 'price-check', hotkey: 'D' }] };
    const after = start(poe1);

    expect(titles(after)).toEqual([]);
    expect(widget({ widgets: [{ ...after.widgets[0], wmTitle: 'pc' }] }, 'pc')).not.toHaveProperty(
      'stashSearchesOffered',
    );
  });
});
