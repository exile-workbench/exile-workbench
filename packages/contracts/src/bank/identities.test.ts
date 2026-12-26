// @layer unit. S27 R12 / AC13: the identities answer's two fixtures parse strict, and an exit address member refuses.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import { BankIdentitiesAnswerSchema, type BankIdentitiesAnswer } from './identities.ts';

const answerOf = (file: string): BankIdentitiesAnswer => {
  const raw = parseJsonText(readFixture(`packages/contracts/fixtures/bank/${file}`));
  if (!raw.ok) {
    throw new Error(`${file} is not JSON`);
  }
  return BankIdentitiesAnswerSchema.parse(raw.value);
};

describe('BankIdentitiesAnswer', () => {
  it('the one-identity and three-identity fixtures parse, an identity with an exit address member refuses, and module null marks the default identity', () => {
    const one = answerOf('identities-one.json');
    const three = answerOf('identities-three.json');
    expect(one.modules).toEqual([]);
    expect(one.identities.map((i) => [i.id, i.module])).toEqual([['own', null]]);
    expect(three.identities.map((i) => [i.id, i.module])).toEqual([
      ['own', null],
      ['a-1', 'fixture-module'],
      ['a-2', 'fixture-module'],
    ]);
    expect(three.identities.map((i) => i.bank.identity)).toEqual(['own', 'a-1', 'a-2']);

    const withAddress = {
      ...three,
      identities: three.identities.map((i) => ({ ...i, address: '192.0.2.7' })),
    };
    const refused = BankIdentitiesAnswerSchema.safeParse(withAddress);
    expect(refused.error?.issues.map((i) => i.path)).toEqual([
      ['identities', 0],
      ['identities', 1],
      ['identities', 2],
    ]);
  });
});
