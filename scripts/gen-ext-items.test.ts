// @layer module. S33 R20: what gen-ext-items records of the game's exports (whose lines, which are left out, GGG's markup read as the item shows it), on inline inputs, and the script itself without its inputs.
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript, tempFolders } from '../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import { recordItems } from './lib/ext-items-record.mjs';

type Raw = Parameters<typeof recordItems>[0];
type Base = Raw['bases'][string];

const base = (name: string, itemClass: string, more: Partial<Base> = {}): Base => ({
  name,
  item_class: itemClass,
  release_state: 'released',
  implicits: [],
  properties: {},
  ...more,
});
const raw = (bases: Raw['bases'], more: Partial<Raw> = {}): Raw => ({
  bases,
  mods: {},
  essences: {},
  uniques: {},
  baseRows: [],
  flavour: [],
  strings: [],
  packs: [],
  ...more,
});

describe('recordItems', () => {
  it('a card keeps its flavour as own text and its reward as avoid-only lines, GGG’s markup read as the card shows it', () => {
    const recorded = recordItems(
      raw(
        {
          card: base('A Familiar Call', 'DivinationCard', {
            properties: {
              description:
                '<magicitem>{Jewellery of Farrul}\r\n<default>{Item Level:} <normal>{100}',
              directions: '',
            },
          }),
        },
        {
          baseRows: [{ Id: 'card', Name: 'A Familiar Call', FlavourTextKey: 0 }],
          flavour: [{ Id: 'x', Text: 'She called,\r\n<size:20>{[Bond|we answered].}' }],
        },
      ),
      [],
    );

    expect(recorded.items).toEqual([
      {
        n: 'A Familiar Call',
        c: 'DivinationCard',
        t: ['She called,', 'we answered.'],
        a: ['Jewellery of Farrul', 'Item Level: 100'],
      },
    ]);
  });

  it('an implicit, an ember’s effect and an essence’s effect per item class are avoid-only lines', () => {
    const recorded = recordItems(
      raw(
        {
          ember: base('Ember of Frogs', 'NecropolisPack'),
          essence: base('Essence of Wrath', 'StackableCurrency'),
          ring: base('Ruby Ring', 'Ring', { implicits: ['fire'] }),
        },
        {
          mods: { fire: { text: '+(20-30)% to Fire Resistance' }, none: { text: null } },
          essences: { essence: { mods: { Belt: 'fire', Ring: 'none' } } },
          baseRows: [{ Id: 'ember', Name: 'Ember of Frogs', FlavourTextKey: null }],
          packs: [{ Item: 0, Description: 'Pack monsters are Harmless Frogs' }],
        },
      ),
      [],
    );

    expect(recorded.items.map((i) => [i.n, i.t, i.a])).toEqual([
      ['Ember of Frogs', [], ['Pack monsters are Harmless Frogs']],
      ['Essence of Wrath', [], ['Belt: +(20-30)% to Fire Resistance']],
      ['Ruby Ring', [], ['+(20-30)% to Fire Resistance']],
    ]);
  });

  it('leaves out placeholders, unreleased items and classes no stash holds; a name of two classes takes the one that still drops', () => {
    const recorded = recordItems(
      raw({
        blank: base(' ', 'StackableCurrency'),
        dnt: base('[DNT - UNUSED] Call', 'Active Skill Gem'),
        early: base('Soon Blade', 'Claw', { release_state: 'unreleased' }),
        shop: base('Mystery Box', 'Microtransaction'),
        old: base('Fine Incubator', 'Incubator'),
        now: base('Fine Incubator', 'IncubatorStackable'),
        vessel: base('Divine Vessel', 'MapFragment'),
        twin: base('Divine Vessel', 'StackableCurrency'),
        map: base('Map', 'InstanceLocalItem'),
      }),
      [],
    );

    expect(recorded.items.map((i) => [i.n, i.c])).toEqual([
      ['Divine Vessel', 'MapFragment'],
      ['Fine Incubator', 'IncubatorStackable'],
      ['Map', 'MapKey'],
    ]);
  });

  it('two records of one name keep as own text only the lines both print, the others are avoid-only', () => {
    const fragment = (directions: string) =>
      base('Mortal Hope', 'MapFragment', { properties: { directions, description: 'Drops.' } });
    const recorded = recordItems(
      raw({ old: fragment('Look up.\nUse it once.'), now: fragment('Look up.\nUse it.') }),
      [],
    );

    expect(recorded.items).toEqual([
      {
        n: 'Mortal Hope',
        c: 'MapFragment',
        t: ['Look up.'],
        a: ['Drops.', 'Use it once.', 'Use it.'],
      },
    ]);
  });

  it('records the help of a class and every popup line with `#` for what the game fills in, and the flavour of only the uniques PoB lacks', () => {
    const picture = (id: string) => ({ visual_identity: { id } });
    const recorded = recordItems(
      raw(
        {},
        {
          strings: [
            { Id: 'ItemDescriptionTincture', Text: 'Right click to activate.' },
            { Id: 'ItemPopupPackDensity', Text: 'Pack Density: {0}' },
            { Id: 'ItemDescriptionPole', Text: '[UNUSED] pole' },
            { Id: 'LoginTitle', Text: 'Log in' },
          ],
          flavour: [
            { Id: 'U1', Text: 'One.' },
            { Id: 'U2', Text: 'Two.' },
          ],
          uniques: {
            a: { name: 'Cortex', ...picture('U1') },
            b: { name: 'Headhunter', ...picture('U2') },
            c: { name: 'Plain', ...picture('U3') },
          },
        },
      ),
      ['Headhunter'],
    );

    expect(recorded.classHelp['Tincture']).toEqual(['Right click to activate.']);
    expect(recorded.help).toEqual(['Right click to activate.', 'Pack Density: #']);
    expect(recorded.uniqueFlavour).toEqual({ Cortex: ['One.'] });
  });
});

// The script's own start: a folder without the exports must end as did-not-run, the recorded file untouched.
describe('gen-ext-items', () => {
  const folders = tempFolders('ew-gen-ext-items-');
  afterEach(folders.removeAll);

  it(
    'a folder without the raw files does not run (exit 2), naming them',
    async () => {
      const script = fileURLToPath(new URL('gen-ext-items.mjs', import.meta.url));
      const ran = await runScript(script, [folders.make()]);

      expect([ran.code, ran.stderr.includes('ClientStrings.json')]).toEqual([2, true]);
    },
    loadScaledMs(60_000),
  );
});
