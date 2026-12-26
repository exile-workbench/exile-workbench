// @layer unit. S27 R15, R16, R18 / AC8: the candidates of a request, from a chooser's answer and the transports the client holds.
import { describe, expect, it } from 'vitest';
import type { TradeTransport } from '../bank/types.ts';
import { candidatesFor, type TransportChooser } from './choose.ts';
import { createFakeTransport, silentAnswer } from './testing.ts';

const transportOf = (id: string): TradeTransport =>
  createFakeTransport(silentAnswer, { id, account: 'x#1', exit: 'proxied' });

const namesOf = (chooser: TransportChooser | undefined): readonly string[] => {
  const home = transportOf('own');
  const all = [home, transportOf('a-1'), transportOf('a-2')];
  return candidatesFor({
    kind: 'search',
    family: 'search',
    priority: 'click',
    origin: 'panel',
    game: 'poe2',
    namesOwnAccount: false,
    chooser,
    held: new Map(all.map((t) => [t.identity.id, t])),
    home,
  }).map((t) => t.identity.id);
};

describe('candidatesFor', () => {
  it("at most two held ids in the chooser's order, duplicates dropped, own appended only when the answer is empty", () => {
    expect(namesOf(() => ['a-2', 'a-2', 'a-9', 'a-1', 'own'])).toEqual(['a-2', 'a-1']);
    expect(namesOf(() => ['a-1', 'own'])).toEqual(['a-1', 'own']);
    expect(namesOf(() => ['a-1'])).toEqual(['a-1']);
    expect(namesOf(() => [])).toEqual(['own']);
    expect(namesOf(() => ['a-9'])).toEqual(['own']);
    expect(namesOf(undefined)).toEqual(['own']);
  });

  it('the chooser reads the kind, the family, the priority, the origin and the game, and a throw is an empty answer', () => {
    const asked: unknown[] = [];
    const answered = namesOf((request) => {
      asked.push(request);
      throw new Error('no route');
    });
    expect(answered).toEqual(['own']);
    expect(asked).toEqual([
      { kind: 'search', family: 'search', priority: 'click', origin: 'panel', game: 'poe2' },
    ]);
  });
});
