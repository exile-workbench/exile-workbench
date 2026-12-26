// @layer unit. S29 R7, R9: GGG's stash answer, the list with tab 0's items, a tab without the list, a later member kept, a bad item naming its member.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCase } from '../../fixtures/mutate.ts';
import { stashItemsAnswerCase } from '../../fixtures/stash.cases.ts';
import { parseJson, parseWith } from '../common/parse.ts';
import { StashItemsAnswerSchema } from './items-answer.ts';

const POE1 = 'packages/trade/src/client/fixtures/poe1';

const bodyOf = (name: string): unknown => {
  const tape = parseJson(readFixture(`${POE1}/${name}`), z.object({ body: z.string() }), name);
  const body = tape.ok ? parseJson(tape.value.body, z.unknown(), name) : tape;
  return body.ok ? body.value : body.error;
};

const parse = (raw: unknown) => parseWith(StashItemsAnswerSchema, 'StashItemsAnswer', raw);

describe('StashItemsAnswer', () => {
  it('the list answer parses with numTabs 4, 4 tabs and the items of tab 0', () => {
    const parsed = parse(bodyOf('stash-list-4tabs.json'));
    const answer = parsed.ok ? parsed.value : null;
    expect(answer?.numTabs).toBe(4);
    expect(answer?.tabs?.map((tab) => [tab.i, tab.type])).toEqual([
      [0, 'CurrencyStash'],
      [1, 'PremiumStash'],
      [2, 'NormalStash'],
      [3, 'QuadStash'],
    ]);
    expect(answer?.items.map((item) => item.typeLine)).toEqual(['Chaos Orb']);
  });

  it('a tab answer parses with no tabs', () => {
    const parsed = parse(bodyOf('stash-tab-1.json'));
    expect(parsed.ok && 'tabs' in parsed.value).toBe(false);
    expect(parsed.ok ? parsed.value.items.length : 0).toBe(1);
  });

  it('a later member of the answer, a tab or an item is kept', () => {
    const parsed = parse({
      numTabs: 1,
      tabs: [{ id: 't', n: 'T', i: 0, type: 'PremiumStash', later: 1 }],
      items: [
        { id: 'a', typeLine: 'Orb', baseType: 'Orb', name: '', frameType: 5, icon: 'x', later: 2 },
      ],
      later: 3,
    });
    expect(
      parsed.ok
        ? [
            parsed.value['later'],
            parsed.value.tabs?.[0]?.['later'],
            parsed.value.items[0]?.['later'],
          ]
        : [],
    ).toEqual([3, 1, 2]);
  });

  it('a bad item refuses the whole answer naming items.0.typeLine', () => {
    const parsed = parse(bodyOf('stash-bad-shape.json'));
    expect(parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path.join('.'))).toEqual([
      'items.0.typeLine',
    ]);
  });

  it('every mutation row fails at its path', () => {
    expect(runCase(stashItemsAnswerCase).filter((row) => !row.passed)).toEqual([]);
  });
});
