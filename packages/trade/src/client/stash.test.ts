// @layer module. S29 R7, AC5: the PoE1 stash call, its path, family and archive stream, home only and never a chooser, and its refusals.
import { describe, expect, it } from 'vitest';
import type { TransportResponse } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createTradeClient } from './create.ts';
import { fakeClientDeps, tapeAnswer } from './games.testing.ts';
import { createFakeBank, createFakeTransport, createMemoryArchive } from './testing.ts';

const POE1 = 'packages/trade/src/client/fixtures/poe1';
const LIST_PATH =
  '/character-window/get-stash-items?accountName=x%231234&realm=pc&league=Mercenaries&tabs=1&tabIndex=0';

const rigOf = (answer: TransportResponse) => {
  const sent: string[] = [];
  const asked: string[] = [];
  const bank = createFakeBank();
  const archive = createMemoryArchive();
  const transportOf = (id: string) =>
    createFakeTransport(
      async (request) => {
        sent.push(`${id} ${request.method} ${request.path}`);
        return Promise.resolve({ ok: true, value: answer });
      },
      { id, account: 'x#1234', exit: 'proxied' },
    );
  const client = createTradeClient(
    {
      ...fakeClientDeps({
        transport: transportOf('own'),
        bank,
        archive,
        clock: createFakeClock({ wallMs: 1_800_000_000_000 }),
      }),
      others: [transportOf('a-1')],
      choose: (request) => {
        asked.push(request.kind);
        return ['a-1'];
      },
    },
    { game: 'poe1' },
  );
  return { client, sent, asked, bank, archive };
};

const call = () =>
  ({
    league: 'Mercenaries',
    account: 'x#1234',
    tabIndex: 0,
    withTabs: true,
    priority: 'background',
    origin: 'stash-watch-poe1',
    signal: new AbortController().signal,
  }) as const;

describe('stashTabs', () => {
  it('account x#1234 and league Mercenaries send GET /character-window/get-stash-items?accountName=x%231234&realm=pc&league=Mercenaries&tabs=1&tabIndex=0 after one acquire of family stash-items, on the default identity while a chooser answers another identity, and the record lands on stream trade-stash under archive\\poe1', async () => {
    const rig = rigOf(tapeAnswer(`${POE1}/stash-list-4tabs.json`));

    const result = await rig.client.stashTabs(call());

    expect(result.ok && result.value.numTabs).toBe(4);
    expect(rig.sent).toEqual([`own GET ${LIST_PATH}`]);
    expect(rig.asked).toEqual([]);
    expect(rig.bank.requests.map((r) => [r.identity, r.family, r.priority])).toEqual([
      ['own', 'stash-items', 'background'],
    ]);
    // The store files a record under archive\poe1\trade-stash by its game and kind (facade-stash.test.ts).
    expect(rig.archive.records.map((r) => [r.game, r.kind, r.url])).toEqual([
      ['poe1', 'stash', LIST_PATH],
    ]);
  });

  it('the positive control: a market fetch of the same client asks the chooser and goes on the other identity', async () => {
    const rig = rigOf(tapeAnswer('packages/contracts/fixtures/trade/poe1-fetch.json'));
    const { priority, origin, signal, league } = call();
    await rig.client.fetch({
      priority,
      origin,
      signal,
      league,
      queryId: 'q1',
      ids: ['ab'],
      parentId: null,
    });
    expect(rig.asked).toEqual(['fetch']);
    expect(rig.sent).toEqual(['a-1 GET /api/trade/fetch/ab?query=q1']);
  });

  it('withTabs false omits tabs=1, and the league and account are each percent-encoded', async () => {
    const rig = rigOf(tapeAnswer(`${POE1}/stash-tab-1.json`));
    const result = await rig.client.stashTabs({
      ...call(),
      league: 'Hardcore Mercenaries',
      account: 'a b&c#1',
      tabIndex: 3,
      withTabs: false,
    });
    expect(result.ok).toBe(true);
    expect(rig.sent).toEqual([
      'own GET /character-window/get-stash-items?accountName=a%20b%26c%231&realm=pc&league=Hardcore%20Mercenaries&tabIndex=3',
    ]);
  });

  it('a 429 answers a rate-limited TradeError with its line archived', async () => {
    const rig = rigOf(tapeAnswer(`${POE1}/poe1-429.json`));
    const result = await rig.client.stashTabs(call());
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'trade-error', class: 'rate-limited', status: 429 },
    });
    expect(rig.archive.records).toHaveLength(1);
  });

  it('an answer the schema refuses is a shape failure naming items.0.typeLine', async () => {
    const rig = rigOf(tapeAnswer(`${POE1}/stash-bad-shape.json`));
    const result = await rig.client.stashTabs(call());
    const error = result.ok ? null : result.error;
    expect(error).toMatchObject({ kind: 'transport', cause: 'shape' });
    expect(error?.kind === 'transport' ? error.detail : '').toContain('items.0.typeLine');
  });

  it('a bad league, account or tab index is refused before any acquire', async () => {
    const rig = rigOf(tapeAnswer(`${POE1}/stash-tab-1.json`));
    const results = [
      await rig.client.stashTabs({ ...call(), league: '..' }),
      await rig.client.stashTabs({ ...call(), account: '' }),
      await rig.client.stashTabs({ ...call(), tabIndex: -1 }),
      await rig.client.stashTabs({ ...call(), tabIndex: 1.5 }),
    ];
    expect(results.map((r) => !r.ok && r.error.kind === 'refused' && r.error.reason)).toEqual([
      'invalid-input',
      'invalid-input',
      'invalid-input',
      'invalid-input',
    ]);
    expect(rig.bank.requests).toEqual([]);
  });
});
