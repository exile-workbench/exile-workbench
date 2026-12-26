// @layer unit. F3b: every item-text event APT main sends is logged with its target and the item's class and name, and still sent unchanged, the page a broadcast skips included.
import { describe, expect, it } from 'vitest';
import { itemHead } from './ew-routes.ts';
import { logItemText, type EventPipe } from './item-text-log.ts';

const TIARA =
  'Item Class: Helmets\nRarity: Normal\nSuperior Sandsworn Tiara\n--------\nQuality: +6%';

describe('item-text log', () => {
  it('logs an item-text event with its target and item head, forwards every event unchanged, and logs no other event', () => {
    const sent: unknown[] = [];
    const lines: string[] = [];
    const pipe: EventPipe = {
      sendEventTo: (target, event, except) => {
        sent.push([target, event, except]);
      },
    };
    logItemText(pipe, (line) => {
      lines.push(line);
    });

    const itemText = {
      name: 'MAIN->CLIENT::item-text',
      payload: { target: 'price-check', clipboard: TIARA, position: { x: 1, y: 2 } },
    };
    const other = { name: 'MAIN->CLIENT::widget-action', payload: { target: 'x' } };
    const saver = {};
    pipe.sendEventTo('last-active', itemText);
    pipe.sendEventTo('broadcast', other, saver);

    expect(sent).toEqual([
      ['last-active', itemText, undefined],
      ['broadcast', other, saver],
    ]);
    expect(lines).toEqual([
      'ew: item-text target=price-check item=Helmets | Superior Sandsworn Tiara',
    ]);
  });

  it("the head of an item the character cannot use holds its name, not the client's notice", () => {
    const boots =
      'Item Class: Boots\nRarity: Rare\nYou cannot use this item. Its stats will be ignored\n--------\nDread Stride\nTwo-Toned Boots';
    expect(itemHead(boots)).toBe('Boots | Dread Stride');
  });
});
