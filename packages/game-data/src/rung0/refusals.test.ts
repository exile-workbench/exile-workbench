// @layer unit. S6 R15: the refusals before the route: the text's size and copy mode, EE2's parse error, and the unmapped lines with the four warnings that let a line through.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { lineNotRead, refuseText, unmappedLines } from './refusals.ts';

const TFX = 'packages/game-data/test/fixtures/poe2/tfx';
const NOT_ADVANCED = 'itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)';

describe('refusals', () => {
  it('empty or over 1048576 bytes is bad-request, text without Advanced Mod Descriptions not-advanced, a parse error line-not-read with the first unread line, and unmapped lines refuse except the rune, granted-skill, waystone and resolved-unique warnings', () => {
    // Size: bytes, not characters; 1048576 bytes pass the size check.
    expect(refuseText('')).toEqual({ reason: 'bad-request', error: 'itemText is empty' });
    const plate = 'Item Class: Rings\nRarity: Normal\n';
    const atLimit = `${plate}${'a'.repeat(1_048_576 - plate.length)}`;
    expect(new TextEncoder().encode(atLimit)).toHaveLength(1_048_576);
    expect(refuseText(atLimit)).toBeNull();
    expect(refuseText(`${atLimit}a`)).toEqual({
      reason: 'bad-request',
      error: 'itemText is over 1048576 bytes',
    });
    // A two-byte character counts twice.
    expect(refuseText(`Item Class: Rings\nRarity: Normal\n${'é'.repeat(524_288)}`)?.reason).toBe(
      'bad-request',
    );

    // Copy mode: an advanced copy passes, a plain rare copy is not-advanced.
    expect(refuseText(readFixture(`${TFX}/ring-rare.txt`))).toBeNull();
    expect(refuseText(readFixture(`${TFX}/sceptre-rare-desecrated-grants-skill.txt`))).toBeNull();
    expect(refuseText('Item Class: Rings\nRarity: Rare\nRune Loop\nPrismatic Ring\n')).toEqual({
      reason: 'not-advanced',
      error: NOT_ADVANCED,
    });
    // A line mentioning a modifier word without the `{ ` header is no advanced copy.
    expect(
      refuseText(
        'Item Class: Rings\nRarity: Rare\nRune Loop\nPrismatic Ring\n--------\nPrefix Modifier\n',
      )?.reason,
    ).toBe('not-advanced');
    // A copy no modifier header decides reads the same in both modes: currency, gem, normal, quest, unidentified.
    for (const name of [
      'exchange-currency-alchemy.txt',
      'exchange-lineage-gem.txt',
      'ring-normal.txt',
      'quest-vial-of-sacred-water.txt',
      'waystone-rare-unidentified.txt',
      'helmet-unique-unidentified-no-implicit.txt',
    ]) {
      expect(refuseText(readFixture(`${TFX}/${name}`)), name).toBeNull();
    }

    // EE2's parse error: the nameplate EE2 could not read, or the base line it found no record for.
    expect(lineNotRead('Classe d’objet: Anneaux\nRareté: Rare\nx', 'item.parse_error')).toEqual({
      reason: 'line-not-read',
      error: 'line not read: Classe d’objet: Anneaux',
    });
    expect(lineNotRead(readFixture(`${TFX}/ring-unique-unknown.txt`), 'item.unknown')).toEqual({
      reason: 'line-not-read',
      error: "line not read: Nobody's Ring Of Nothing",
    });
    expect(lineNotRead(readFixture(`${TFX}/ring-rare.txt`), 'item.unknown').error).toBe(
      'line not read: Prismatic Ring',
    );
    expect(
      lineNotRead(
        'Item Class: Stackable Currency\r\nRarity: Currency\r\nNo Such Orb\r\n',
        'item.unknown',
      ),
    ).toEqual({ reason: 'line-not-read', error: 'line not read: No Such Orb' });
    // 19.12.2026: a copy with an empty base line, or an empty first line, is named by the line it lacks, never "".
    const noBase = 'Item Class: \nRarity: Rare\nAgent Item\n\n--------\n+1 to Strength';
    expect(lineNotRead(noBase, 'item.unknown').error).toBe('line not read: (no base line)');
    expect(lineNotRead(`\n${noBase}`, 'item.parse_error').error).toBe(
      'line not read: (no first line)',
    );

    // Unmapped lines: every other line refuses with its type, joined by "; ".
    const plain = { waystone: false, resolvedUnique: false };
    expect(unmappedLines({ ...plain, unknownModifiers: [] })).toEqual({ ok: true, value: [] });
    expect(
      unmappedLines({
        ...plain,
        unknownModifiers: [
          { text: 'Grants a mod no stat maps', type: 'explicit' },
          { text: '+6 to Intelligence (rune)', type: 'rune' },
          { text: 'An odd implicit', type: 'implicit' },
        ],
      }),
    ).toEqual({
      ok: false,
      error: {
        reason: 'unmapped-lines',
        error:
          'unmapped lines: explicit line: Grants a mod no stat maps; implicit line: An odd implicit',
      },
    });
    // A rune, an added rune and a granted skill are left out of the search: one warning names them in the copy's order.
    expect(
      unmappedLines({
        ...plain,
        unknownModifiers: [
          { text: 'Grants Skill: Level 10 Skeletal Warrior Minion', type: 'skill' },
          { text: '+6 to Intelligence (rune)', type: 'rune' },
          { text: '+1 to Level of all Minion Skills', type: 'added-rune' },
        ],
      }),
    ).toEqual({
      ok: true,
      value: [
        '3 lines are not in the search, so the price ignores them: skill line: Grants Skill: Level 10 Skeletal Warrior Minion; rune line: +6 to Intelligence (rune); added-rune line: +1 to Level of all Minion Skills',
      ],
    });
    // A waystone's unmapped line is a warning: its exact search sends no mod.
    expect(
      unmappedLines({
        waystone: true,
        resolvedUnique: false,
        unknownModifiers: [{ text: 'Area has an odd mod', type: 'explicit' }],
      }),
    ).toEqual({
      ok: true,
      value: [
        '1 line is not in the search, so the price ignores it: explicit line: Area has an odd mod',
      ],
    });
    // A resolved unique is searched by name and base: its unmapped line is a warning.
    expect(
      unmappedLines({
        waystone: false,
        resolvedUnique: true,
        unknownModifiers: [{ text: 'A unique line', type: 'explicit' }],
      }),
    ).toEqual({
      ok: true,
      value: ['1 line is not in the search, so the price ignores it: explicit line: A unique line'],
    });
  });
});
