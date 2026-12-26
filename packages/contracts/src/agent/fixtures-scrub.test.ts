// @layer unit. S34 R25 / AC25, S35 R6, R13, R14: every M3d agent schema parses its scrubbed fixture, and no agent fixture holds a name that is not a placeholder.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { AGENT_M3D_FILES } from '../../fixtures/agent-m3d-parse.ts';
import { agentM3dCases } from '../../fixtures/agent-m3d.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJsonText } from '../json.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ACCOUNT = /^(Account|Seller)\d+#\d{4}$/u;
const CHARACTER = /^Character\d+$/u;
const PLACEHOLDER_BY_KEY: Readonly<Record<string, RegExp>> = {
  account: ACCOUNT,
  accountName: ACCOUNT,
  seller: ACCOUNT,
  lastCharacterName: /^Seller\d+Char$/u,
  stash: /^Tab\d+$/u,
  tabName: /^Tab\d+$/u,
} as const;

/** The names a query string carries (`?account=..&name=..`), checked as their members would be. */
const queryNames = (text: string, at: string): string[] => {
  const query = new URLSearchParams(text.slice(1));
  return [
    ...query
      .getAll('account')
      .filter((v) => !ACCOUNT.test(v))
      .map((v) => `${at}?account=${v}`),
    ...query
      .getAll('name')
      .filter((v) => !CHARACTER.test(v))
      .map((v) => `${at}?name=${v}`),
  ];
};

/** An object naming a character: a list row ({name, class, level}) or a character ask ({account, name}). */
const namesCharacter = (value: Readonly<Record<string, unknown>>): boolean =>
  typeof value['name'] === 'string' &&
  (('class' in value && 'level' in value) || typeof value['account'] === 'string');

/** Every account, seller, character or tab name in `value` that is not a placeholder, by its path. */
const unscrubbed = (value: unknown, at: string): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, i) => unscrubbed(item, `${at}/${String(i)}`));
  }
  if (typeof value === 'string') {
    return value.startsWith('?') ? queryNames(value, at) : [];
  }
  if (!isRecord(value)) {
    return [];
  }
  const found = Object.entries(value).flatMap(([key, member]) => {
    const pattern = PLACEHOLDER_BY_KEY[key];
    const bad = typeof member === 'string' && pattern !== undefined && !pattern.test(member);
    // An account object of a trade listing names its seller in `name`.
    const seller = key === 'account' && isRecord(member) ? member['name'] : undefined;
    const badSeller = typeof seller === 'string' && !ACCOUNT.test(seller);
    return [
      ...(bad ? [`${at}/${key}=${member}`] : []),
      ...(badSeller ? [`${at}/${key}/name=${seller}`] : []),
      ...unscrubbed(member, `${at}/${key}`),
    ];
  });
  const name = value['name'];
  const badName = namesCharacter(value) && typeof name === 'string' && !CHARACTER.test(name);
  return badName ? [...found, `${at}/name=${name}`] : found;
};

/** Every agent fixture: M1's three and M3d's eight. */
const AGENT_FILES = [
  'agent-trade-search.json',
  'agent-price-item-poe2.json',
  'agent-rates-poe2.json',
  ...AGENT_M3D_FILES,
] as const;

const fixtureJson = (file: string): unknown => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${file}`));
  if (!parsed.ok) {
    throw new Error(`${file} is not JSON`);
  }
  return parsed.value;
};

describe('agent fixtures', () => {
  it("every agent schema parses its scrubbed fixture's request, response and errors under S1 R28's rule", () => {
    const rows = agentM3dCases.flatMap(runCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    const read = new Set(
      agentM3dCases.flatMap((c) => c.fixtures.map((f) => f.file.split('#')[0] ?? '')),
    );
    expect([...read]).toEqual(
      expect.arrayContaining(AGENT_M3D_FILES.map((f) => `packages/contracts/fixtures/agent/${f}`)),
    );
    // Each file is read by an ask or answer case, and a file with `errors` by a refusal case too.
    const readers = (file: string): string[] =>
      agentM3dCases
        .filter((c) =>
          c.fixtures.some((f) => f.file.startsWith(`packages/contracts/fixtures/agent/${file}#`)),
        )
        .map((c) => c.name);
    for (const file of AGENT_M3D_FILES) {
      const json = fixtureJson(file);
      const hasErrors = isRecord(json) && isRecord(json['errors']);
      const names = readers(file);
      expect(
        names.some((n) => !n.includes('Refusal')),
        file,
      ).toBe(true);
      expect(
        names.some((n) => n.includes('Refusal')),
        file,
      ).toBe(hasErrors);
    }
  });
  it('no fixture holds an account, seller, character or tab name that is not a placeholder', () => {
    const found = AGENT_FILES.flatMap((file) => unscrubbed(fixtureJson(file), file));
    expect(found).toEqual([]);
    // The scan sees a real name in each place it reads.
    const planted = {
      listRequest: { account: 'Somebody#0000' },
      characters: [{ name: 'RealName', class: 'Witch', level: 90 }],
      listing: { account: { name: 'Trader#4242', lastCharacterName: 'TraderWitch' } },
      request: '?game=poe2&account=x%231&name=RealName',
      tab: { stash: 'Currency' },
    };
    expect(unscrubbed(planted, 'planted')).toEqual([
      'planted/listRequest/account=Somebody#0000',
      'planted/characters/0/name=RealName',
      'planted/listing/account/name=Trader#4242',
      'planted/listing/account/lastCharacterName=TraderWitch',
      'planted/request?account=x#1',
      'planted/request?name=RealName',
      'planted/tab/stash=Currency',
    ]);
  });
});
