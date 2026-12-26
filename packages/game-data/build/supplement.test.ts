// @layer unit. S6 R14 (amended 13.12.2026): the merge of our rows under EE2's: an EE2 row, trade id or matcher always wins, a name's rows stay one run, a matcher text stays on one line.
import { parseJsonText } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mergeItems, mergeStats, rowText } from './supplement.ts';

const nd = (...rows: object[]): string => rows.map((r) => `${rowText(r)}\n`).join('');
/** The rows of a text: an extended line may order its keys anew. */
const read = (ndjson: string): unknown[] =>
  ndjson
    .trim()
    .split('\n')
    .map((line) => {
      const row = parseJsonText(line);
      return row.ok ? row.value : row;
    });

const base = (refName: string, note: string) => ({
  name: refName,
  refName,
  namespace: 'ITEM',
  note,
});
const unique = (refName: string, on: string, note: string) => ({
  name: refName,
  refName,
  namespace: 'UNIQUE',
  unique: { base: on },
  note,
});

it("rowText spells a row as upstream's files do, the pieces EE2 searches included", () => {
  expect(rowText({ ...unique('Hiltless', 'Arced Blade', 'a'), tags: ['x', 1], w: undefined })).toBe(
    '{"name": "Hiltless", "refName": "Hiltless", "namespace": "UNIQUE", "unique": {"base": "Arced Blade"}, "note": "a", "tags": ["x", 1]}',
  );
});

describe('mergeItems', () => {
  it("keeps EE2's row where both hold the key and adds ours where EE2 has none, a base and a unique of one name apart", () => {
    const ee2 = nd(base('Frayed Shoes', 'ee2'), unique('Hiltless', 'Arced Blade', 'ee2'));
    const ours = nd(
      base('Frayed Shoes', 'ours'),
      base('Hiltless', 'ours'),
      unique('Hiltless', 'Arced Blade', 'ours'),
    );
    const { text, added, retired } = mergeItems(ee2, ours);
    expect(text).toBe(`${ee2}${nd(base('Hiltless', 'ours'))}`);
    expect([added, retired]).toEqual([['Hiltless'], ['Frayed Shoes', 'Hiltless']]);
  });

  it("puts a new base of a unique EE2 knows right behind EE2's rows of it, where EE2 reads the run", () => {
    const first = unique('Beetlebite', 'Velour Shoes', 'ee2');
    const other = unique('Blackheart', 'Iron Ring', 'ee2');
    const ours = unique('Beetlebite', 'Threaded Shoes', 'ours');
    expect(mergeItems(nd(first, other), nd(ours)).text).toBe(nd(first, ours, other));
  });

  it('drops the placeholder rows of either table, and keeps a real unique of the same base and a row with no name', () => {
    const nameless = { namespace: 'UNIQUE', unique: { base: 'Ring' } };
    const ee2 = nd(
      base('[DNT] Not Shown To Players', 'ee2'),
      base('[UNUSED] Old Orb', 'ee2'),
      unique('Greentusk', 'Sanctuary Sword', 'ee2'),
      unique('INCOMPLETE', 'Sanctuary Sword', 'ee2'),
      nameless,
    );
    const ours = nd(
      unique('INCOMPLETE', 'Hook Axe', 'ours'),
      unique('Incomplete Life', 'Ring', 'ours'),
    );
    const { text, added } = mergeItems(ee2, ours);
    expect(text).toBe(
      nd(
        unique('Greentusk', 'Sanctuary Sword', 'ee2'),
        nameless,
        unique('Incomplete Life', 'Ring', 'ours'),
      ),
    );
    expect(added).toEqual(['Incomplete Life']);
  });

  it('refuses a line that is no item record', () => {
    expect(() => mergeItems('{"name":1}\n', '')).toThrow(/items\.ndjson line does not parse/);
  });
});

const stat = (ref: string, ids: Record<string, string[]>, more: object = {}) => ({
  ref,
  better: 1,
  matchers: [{ string: ref }],
  trade: { ids },
  ...more,
});

describe('mergeStats', () => {
  const crit = stat('#% increased Critical Hit Chance', { explicit: ['explicit.stat_1'] });

  it("adds a new stat's line, and drops ours once EE2 holds its ids", () => {
    const ours = stat('Damage with Ambushing Skills', { explicit: ['explicit.stat_2'] });
    expect(mergeStats(nd(crit), nd(ours)).text).toBe(nd(crit, ours));
    const caughtUp = { ...ours, better: -1 };
    const again = mergeStats(nd(crit, caughtUp), nd(ours));
    expect(again.text).toBe(nd(crit, caughtUp));
    expect(again.retired).toEqual(['Damage with Ambushing Skills']);
  });

  it("gives EE2's line only the mod types it lacks, its own members unchanged", () => {
    const ours = stat(
      crit.ref,
      { rune: ['rune.stat_1'] },
      { better: -1, matchers: [{ string: crit.ref }, { string: 'another text' }] },
    );
    const { text } = mergeStats(nd(crit), nd(ours));
    expect(read(text)).toEqual([
      { ...crit, trade: { ids: { explicit: ['explicit.stat_1'], rune: ['rune.stat_1'] } } },
    ]);
  });

  it("adds an option value EE2 lacks and leaves a text EE2 holds under another value to EE2's", () => {
    const option = { option: true, ids: { enchant: ['enchant.stat_9'] } };
    const theirs = {
      ...stat('Allocates #', {}),
      matchers: [{ string: 'Allocates Devastation', value: 1 }],
      trade: option,
    };
    const ours = {
      ...theirs,
      matchers: [
        { string: 'Allocates Devastation', value: 2 },
        { string: 'Allocates Avalanche', value: 3 },
      ],
    };
    const { text } = mergeStats(nd(theirs), nd(ours));
    expect(read(text)).toEqual([
      { ...theirs, matchers: [...theirs.matchers, ...ours.matchers.slice(1)] },
    ]);
  });

  it('a second stat of a text EE2 knows goes in as the group of both, and alone is a conflict that changes nothing', () => {
    const local = stat(crit.ref, { explicit: ['explicit.stat_7'] });
    const alone = mergeStats(nd(crit), nd(local));
    expect([alone.text, alone.conflicts]).toEqual([nd(crit), [crit.ref]]);
    const resolve = { strat: 'select', test: ['WEAPON', null] };
    const group = { resolve, stats: [local, { ...crit, better: -1 }] };
    expect(read(mergeStats(nd(crit), nd(group)).text)).toEqual([{ resolve, stats: [local, crit] }]);
    // EE2 then groups them itself: ours retires.
    const theirs = nd({
      resolve: { strat: 'select', test: [null, 'WEAPON'] },
      stats: [crit, local],
    });
    const after = mergeStats(theirs, nd(group));
    expect([after.text, after.retired]).toEqual([theirs, [crit.ref]]);
  });
});

describe('mergeStats over any two tables', () => {
  // Few texts and numbers, so rows of the two tables collide often.
  const anyStat = fc
    .record({
      ref: fc.constantFrom('# to Life', '#% more Damage', 'Cannot be Frozen', '# to Stealth'),
      number: fc.integer({ min: 1, max: 5 }),
      types: fc.uniqueArray(fc.constantFrom('explicit', 'implicit', 'rune'), { minLength: 1 }),
      second: fc.option(fc.constantFrom('#% less Damage', '# of Life'), { nil: undefined }),
    })
    .map(({ ref, number, types, second }) =>
      stat(
        ref,
        Object.fromEntries(types.map((t) => [t, [`${t}.stat_${String(number)}`]])),
        second === undefined ? {} : { matchers: [{ string: ref }, { string: second }] },
      ),
    );
  /** The texts of a table that stand on two lines. */
  const repeated = (ndjson: string): string[] => {
    const texts = [...ndjson.matchAll(/^.*$/gmu)].flatMap(([line]) => [
      ...new Set([...line.matchAll(/"string": "([^"]+)"/gu)].map((m) => String(m[1]))),
    ]);
    return texts.filter((t, i) => texts.indexOf(t) !== i);
  };
  // EE2's own table keeps that rule, so the generated one does: each text and each number once.
  const ee2Table = fc
    .uniqueArray(anyStat, {
      selector: (s) => JSON.stringify(s.trade.ids).replace(/\D/gu, '').slice(0, 1),
      maxLength: 4,
    })
    .filter((rows) => repeated(nd(...rows)).length === 0);

  it('no matcher text stands on two lines after a merge that had none', () => {
    fc.assert(
      fc.property(ee2Table, fc.array(anyStat, { maxLength: 5 }), (theirs, ours) => {
        expect(repeated(mergeStats(nd(...theirs), nd(...ours)).text)).toEqual([]);
      }),
    );
  });

  it('merging the same rows again changes nothing', () => {
    fc.assert(
      fc.property(ee2Table, fc.array(anyStat, { maxLength: 5 }), (theirs, ours) => {
        const once = mergeStats(nd(...theirs), nd(...ours)).text;
        expect(mergeStats(once, nd(...ours)).text).toBe(once);
      }),
    );
  });
});
