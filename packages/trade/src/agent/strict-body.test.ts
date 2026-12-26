// @layer unit. S34 R3, AC3: a door body is read strictly, every refusal a 400 with the door's prefix and the old wire's text.
import { describe, expect, it } from 'vitest';
import { AgentSearchRequestSchema } from '@exile-workbench/contracts';
import { AGENT_BODY_CAPS, AGENT_PREFIX, readAgentBody } from './strict-body.ts';

const SEARCH = { query: { query: { status: { option: 'securable' } } }, purpose: 'test' } as const;

const textOf = (raw: string): unknown => {
  const read = readAgentBody(raw, AgentSearchRequestSchema, 'search');
  return read.ok ? read : { failure: read.failure };
};

const badRequest = (text: string): unknown => ({ failure: { kind: 'bad-request', text } });

describe('readAgentBody', () => {
  it("an unknown member, a wrong type, a body one byte over the cap and a non-object answer 400 with the door's prefix and the fixture's text", () => {
    expect(textOf(JSON.stringify({ ...SEARCH, league: 'Standard' }))).toEqual(
      badRequest('bad agent search: unknown field "league"'),
    );
    expect(textOf(JSON.stringify({ ...SEARCH, top: 'ten' }))).toEqual(
      badRequest('bad agent search: top must be a number'),
    );
    const body = JSON.stringify(SEARCH);
    const atCap = `${body}${' '.repeat(AGENT_BODY_CAPS.search - body.length)}`;
    expect(readAgentBody(atCap, AgentSearchRequestSchema, 'search')).toEqual({
      ok: true,
      value: SEARCH,
    });
    expect(textOf(`${atCap} `)).toEqual(badRequest('request body larger than 65536 bytes'));
    for (const raw of ['[]', 'null', '"text"', '12', '{"query":', '']) {
      expect(textOf(raw), raw).toEqual(
        badRequest('bad agent search: the body must be a JSON object'),
      );
    }
  });

  it('the cap counts UTF-8 bytes, not characters', () => {
    const body = JSON.stringify({ ...SEARCH, purpose: 'é'.repeat(40000) });
    expect(body.length).toBeLessThan(AGENT_BODY_CAPS.search);
    expect(textOf(body)).toEqual(badRequest('request body larger than 65536 bytes'));
  });

  it('a bad game names the value as the fixture does, and a range or a custom text carries the member', () => {
    expect(textOf(JSON.stringify({ ...SEARCH, game: 'POE2' }))).toEqual(
      badRequest('bad agent search: game must be "poe1" or "poe2", not "POE2"'),
    );
    expect(textOf(JSON.stringify({ ...SEARCH, game: null }))).toEqual(
      badRequest('bad agent search: game must be "poe1" or "poe2", not null'),
    );
    expect(textOf(JSON.stringify({ ...SEARCH, offset: 100 }))).toEqual(
      badRequest('bad agent search: offset must be at most 99'),
    );
    expect(textOf(JSON.stringify({ ...SEARCH, purpose: ' ' }))).toEqual(
      badRequest('bad agent search: purpose is required'),
    );
  });

  it("the caps and prefixes are the spec's and the fixtures'", () => {
    expect(AGENT_BODY_CAPS).toEqual({
      search: 65536,
      price: 1048576,
      ninja: 1048576,
      'item-filters': 1048576,
    });
    expect(AGENT_PREFIX).toEqual({
      search: 'bad agent search: ',
      price: 'bad agent price: ',
      rates: 'bad agent rates: ',
      ninja: 'bad agent ninja prices: ',
      'item-filters': 'bad agent item: ',
      characters: 'bad agent character: ',
      builds: 'bad agent builds: ',
      'build-site': 'bad agent build-site: ',
    });
  });
});
