// @layer unit. S1 R28, AC28: the kept pricer contracts parse under their partial views, the strict schemas refuse each mutation at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AGENT_PRICE_FILE,
  AGENT_PRICE_REQUIRED_MEMBERS,
  agentCases,
  agentPartialCases,
} from '../../fixtures/agent.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJson } from '../common/parse.ts';
import { AgentPriceItemAnswerSchema } from './price.ts';
import { MAX_AGENT_SEARCH_REQUEST_BYTES, parseAgentSearchRequestText } from './search.ts';

const shapeSchema = z.looseObject({ shape: z.record(z.string(), z.boolean()) });

const shapeKeys = (): { marked: string[]; unmarked: string[] } => {
  const contract = parseJson(readFixture(AGENT_PRICE_FILE), shapeSchema, 'AgentPriceContract');
  if (!contract.ok) {
    throw new Error(`${AGENT_PRICE_FILE} holds no shape`);
  }
  const { shape } = contract.value;
  const keys = Object.keys(shape);
  return {
    marked: keys.filter((key) => shape[key] === true),
    unmarked: keys.filter((key) => shape[key] === false),
  };
};

const jsonSchemaMembers = (): { required: string[]; optional: string[] } => {
  const json = z.toJSONSchema(AgentPriceItemAnswerSchema);
  const properties = Object.keys(json.properties ?? {});
  const required = json.required ?? [];
  return { required, optional: properties.filter((key) => !required.includes(key)) };
};

describe('agent doors', () => {
  it("every kept pricer contract without its comment parses under its partial view, and AgentPriceItemAnswer's required members equal the true keys of agent-price-item-poe2's shape", () => {
    const fixtureRows = agentPartialCases()
      .flatMap(runCase)
      .filter((row) => row.row === 'fixture')
      .map((row) => ({ schema: row.schemaCase, label: row.label, passed: row.passed }));
    expect(fixtureRows.filter((row) => !row.passed)).toEqual([]);
    const labelsOf = (schema: string): string[] =>
      fixtureRows.filter((row) => row.schema === schema).map((row) => row.label);
    expect(labelsOf('AgentSearchAnswerPartial')).toEqual(
      expect.arrayContaining([
        'response',
        'pageResponse',
        'emptyPage',
        'partialResponse',
        'poe2Response',
        'nearResponse',
      ]),
    );
    expect(labelsOf('AgentSearchListingPartial')).toContain('sparse');
    expect(labelsOf('AgentRefusalPartial')).toHaveLength(13);
    expect(labelsOf('AgentPriceRefusalPartial')).toHaveLength(10);
    expect(labelsOf('AgentPriceItemAnswerPartial')).toEqual(['ringText', 'uncutGemText']);
    expect(labelsOf('AgentRatesAnswerPartial')).toEqual(['response']);

    const members = jsonSchemaMembers();
    const shape = shapeKeys();
    expect(shape.marked).toEqual([...AGENT_PRICE_REQUIRED_MEMBERS]);
    expect(members.required).toEqual(shape.marked);
    // The shape marks no member false. The optional members are PriceAnswer's (R13), `shown` left out.
    expect(shape.unmarked).toEqual([]);
    expect(members.optional).toEqual([
      'stack',
      'thin',
      'unidentified',
      'uniqueCandidates',
      'lowerRolls',
    ]);
  });

  it('every agent schema passes its fixtures and refuses each mutation row at its path', () => {
    for (const schemaCase of agentCases) {
      expect(schemaCase.fixtures.length, schemaCase.name).toBeGreaterThan(0);
      expect(schemaCase.mutations.length, schemaCase.name).toBeGreaterThan(0);
    }
    const rows = agentCases.flatMap(runCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(new Set(rows.map((row) => row.schemaCase))).toEqual(
      new Set([
        'AgentSearchRequest',
        'AgentSearchRequestPartial',
        'AgentSearchAnswer',
        'AgentSearchAnswerPartial',
        'AgentSearchListing',
        'AgentSearchListingPartial',
        'AgentRefusal',
        'AgentRefusalPartial',
        'AgentPriceRefusal',
        'AgentPriceRefusalPartial',
        'AgentPriceItemRequest',
        'AgentPriceItemRequestPartial',
        'AgentPriceItemAnswer',
        'AgentPriceItemAnswerPartial',
        'AgentRatesAnswer',
        'AgentRatesAnswerPartial',
        'AgentBuildSiteQuery',
        'AgentBuildSiteAnswer',
        'AgentBuildSiteRefusal',
      ]),
    );
  });

  it('a search body over 65536 bytes is refused before its JSON is read, one at the cap parses', () => {
    const body = JSON.stringify({ query: { query: {} }, purpose: 'p' });
    const padding = MAX_AGENT_SEARCH_REQUEST_BYTES - body.length;
    const atCap = parseAgentSearchRequestText(`${body}${' '.repeat(padding)}`);
    expect(atCap).toEqual({ ok: true, value: { query: { query: {} }, purpose: 'p' } });
    const over = parseAgentSearchRequestText(`${body}${' '.repeat(padding + 1)}`);
    expect(over.ok ? [] : over.error.issues).toEqual([
      { path: [], message: 'request body larger than 65536 bytes' },
    ]);
  });
});
