// @layer module. S23 R11 (3.30 Twice Corrupted, 09.12.2026): APT's own corrupted filter carries `twice` through rung 0
// and the listing input, so a twice corrupted copy searches every corrupted item and a once corrupted one the once
// corrupted only (`apt: pathofexile-trade.ts` twice_corrupted), with no code of ours in between.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameData } from '../create-game-data.ts';
import { itemText, loadPoe1GameData } from './apt-core.testkit.ts';

const league = LeagueIdSchema.parse('Covens');
const trade = { collapse: 'api', currency: null, listed: null } as const;
const LISTING = 'packages/game-data/test/fixtures/poe1/listings/corrupted-rare.fetch.json';

/** The captured corrupted rare's row with its plain text's `Corrupted` line read as `line`. */
const listingAs = (line: string): unknown => {
  const raw = readFixture(LISTING);
  const text = /"text":"([^"]+)"/.exec(raw)?.[1] ?? '';
  const plain = Buffer.from(text, 'base64').toString('utf8');
  const changed = plain.replace(/--------(\r?\n)Corrupted\r?\n/, `--------$1${line}$1`);
  const json = parseJsonText(raw.replace(text, Buffer.from(changed).toString('base64')));
  if (!json.ok || (line !== 'Corrupted' && changed === plain)) {
    throw new Error('the listing fixture changed shape');
  }
  return json.value;
};

describe('PoE1 Twice Corrupted', () => {
  let gameData: GameData | null = null;
  const data = (): GameData => {
    if (gameData === null) {
      throw new Error('no PoE1 game data');
    }
    return gameData;
  };
  beforeAll(async () => {
    gameData = await loadPoe1GameData();
  }, 120_000);

  /** The input's APT corrupted filter and the misc filters of the body it sends first. */
  const searched = (out: ReturnType<GameData['buildInput']>) => {
    if (!out.ok || out.value.kind !== 'input') {
      throw new Error(`no input: ${JSON.stringify(out)}`);
    }
    const { input } = out.value;
    const body = data().poe1?.request(input, input.stats);
    if (body?.ok !== true) {
      throw new Error(`no body: ${JSON.stringify(body)}`);
    }
    const misc: unknown = Reflect.get(
      Reflect.get(Reflect.get(body.value.body.query, 'filters') ?? {}, 'misc_filters') ?? {},
      'filters',
    );
    const corrupted: unknown = Reflect.get(Object(input.aptFilters), 'corrupted');
    return { corrupted, misc };
  };

  const copy = (line: string) =>
    searched(
      data().buildInput({
        itemText: `${itemText('11-rare')}\n--------\n${line}\n`,
        unidUnique: null,
        league,
        trade,
      }),
    );
  const listed = (line: string) =>
    searched(data().buildListingInput({ listing: listingAs(line), league, trade }));

  it.each([
    ['Twice Corrupted', true],
    ['Corrupted', false],
  ])('a copy reading %s carries twice %s in its corrupted filter', (line, twice) => {
    expect(copy(line).corrupted).toMatchObject({ value: true, twice });
  });

  it('a Twice Corrupted copy sends no twice_corrupted filter', () => {
    expect(copy('Twice Corrupted').misc).not.toHaveProperty('twice_corrupted');
  });

  it('a once corrupted copy sends twice_corrupted false', () => {
    expect(copy('Corrupted').misc).toMatchObject({ twice_corrupted: { option: 'false' } });
  });

  it.each([
    ['Twice Corrupted', true],
    ['Corrupted', false],
  ])('a listing whose text reads %s carries twice %s', (line, twice) => {
    expect(listed(line).corrupted).toMatchObject({ value: true, twice });
  });
});
