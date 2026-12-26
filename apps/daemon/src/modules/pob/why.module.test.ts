// @layer module. S44 R23, AC29: `why` behind the run route and behind MCP is one text, and the list the command line and the MCP client read holds it.
import { parseJson } from '@exile-workbench/contracts';
import { PobCommandsAnswerSchema, PobRunAnswerSchema } from '@exile-workbench/contracts/pob';
import { bench, twoSetsWorld } from '@exile-workbench/pob/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { pobRigs, toolCall, type PobRig } from './pob.testkit.ts';

/** The text of one MCP tool call by hand, and whether it is an error. */
const toolText = async (rig: PobRig, args: object): Promise<readonly [string, boolean]> => {
  const { content, isError } = await toolCall(rig, 'pob_why', args);
  return [content[0]?.text ?? '', isError === true];
};

describe('why', () => {
  const { start, stopAll } = pobRigs();
  afterEach(stopAll);

  it('gives one text by the route and by MCP and is listed for the command line', async () => {
    const strength = {
      ...{ value: 50, modifier: 'Str', depth: 0, digits: null, condition: null, follows: [] },
      source: { kind: 'character', of: 'Base' },
    } as const;
    const t = bench({
      world: {
        ...twoSetsWorld(),
        moved: () => ({ Str: 50 }),
        lines: () => ({ 'character/none/BASE/Str': [strength] }),
      },
    });
    const rig = await start({ real: t.pob });
    const id = await t.load();
    const said: string[] = [];
    for (const args of [
      { build_id: id, output: 'Str', measure_top: 0 },
      { build_id: id, output: 'Strenght' },
    ]) {
      const answer = PobRunAnswerSchema.parse((await rig.run('why', args)).body);
      const text = answer.ok
        ? answer.text
        : `${answer.code}: ${answer.message}\nhint: ${answer.hint ?? 'none'}`;

      expect(await toolText(rig, args)).toEqual([text, !answer.ok]);
      said.push(text);
    }
    const list = await rig.call('GET', '/pob/commands');
    const listed = parseJson(list.body, PobCommandsAnswerSchema, 'PobCommandsAnswer');

    expect(said).toEqual([
      expect.stringMatching(/^Str: 50, .*\nProven: the formula below makes the number/u),
      expect.stringMatching(/^bad-arguments: PoB does not compute Strenght here/u),
    ]);
    expect(listed.ok && listed.value.commands.map(({ name }) => name)).toContain('why');
  });
});
