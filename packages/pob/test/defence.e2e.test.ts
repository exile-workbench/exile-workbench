// @layer e2e. S43 R47, AC21: `defence` on the real PoB, the report without its temporary sources against a build that has them off.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Outputs } from '../src/engine/protocol.ts';
import { differentNames, xmlOf } from './corpus.testkit.ts';
import {
  rawOf,
  sharedPobs,
  toldOutputs,
  ValueSchema,
  wrongAmong,
  type Opened,
} from './pob.testkit.ts';

const POB_MS = loadScaledMs(60_000);
const shared = sharedPobs();
const STAGES = 'p2-made-stages';
const PERFORATE = 'p1-perforate';

const EndSchema = z.object({ value: ValueSchema });
const HitSchema = z.object({ types: z.array(z.string()), value: ValueSchema });
const ReportSchema = z.object({
  maxHits: z.object({
    binding: HitSchema,
    next: HitSchema.nullable(),
    others: z.array(HitSchema),
  }),
  sections: z.array(
    z.object({ rows: z.array(z.object({ name: z.string(), value: ValueSchema })) }),
  ),
});
const DefenceSchema = z.object({
  defence: ReportSchema,
  all_off: z.object({ without: ReportSchema }),
  sources: z.array(
    z.object({
      name: z.string(),
      temporary: z.boolean(),
      moved: z.array(z.object({ name: z.string(), before: EndSchema, after: EndSchema })),
    }),
  ),
});
type Told = z.infer<typeof DefenceSchema> & { readonly text: string };

const defenceOf = async (pob: Opened, id: string): Promise<Told> => {
  const { text, data } = await pob.answered('defence', { build_id: id });
  return { ...DefenceSchema.parse(data), text };
};

const capital = (type: string): string => `${type.charAt(0).toUpperCase()}${type.slice(1)}`;

/** Every figure a report prints, by the name of PoB's output. */
const figuresOf = ({ maxHits, sections }: z.infer<typeof ReportSchema>): Outputs => {
  const { binding, next, others } = maxHits;
  const hits = [binding, ...(next === null ? [] : [next]), ...others];
  return new Map([
    ...hits.flatMap(({ types, value }) =>
      types.flatMap((type) => rawOf(`${capital(type)}MaximumHitTaken`, value)),
    ),
    ...sections.flatMap(({ rows }) => rows.flatMap(({ name, value }) => rawOf(name, value))),
  ]);
};

/** The source alone off, as the answer tells it, against a build that has only that one off. */
const wrongAlone = async (
  pob: Opened,
  {
    id,
    told,
    source,
    change,
  }: {
    readonly id: string;
    readonly told: Told;
    readonly source: string;
    readonly change: object;
  },
): Promise<readonly string[]> => {
  const now = figuresOf(told.defence);
  const off = await pob.made('change', { build_id: id, changes: [change] });
  const want = await pob.outputs(off, [...now.keys()]);
  // The binding max hit is one of the five, named apart.
  const moved = (told.sources.find(({ name }) => name.endsWith(source))?.moved ?? []).filter(
    ({ name }) => name !== 'Binding',
  );
  const after = new Map(moved.flatMap(({ name, after: end }) => rawOf(name, end.value)));
  return [
    ...(after.size === 0 ? [`${source} moves nothing`] : []),
    ...wrongAmong(want, after),
    ...differentNames(now, want)
      .filter((name) => !after.has(name))
      .map((name) => `${name} moved and is not told`),
  ];
};

const config = (option: string, value: unknown) => ({ kind: 'config', option, value }) as const;
const flask = (slot: string) => ({ kind: 'flask', slot, on: false }) as const;
const MOLTEN_SHELL = {
  ...{ kind: 'skill-choices', skill: '#8.1', gem: 'Molten Shell', on: false },
} as const;

/** Every temporary source of the build, read off its file by hand. */
const ALL_OFF = [
  ...[
    'usePowerCharges',
    'useFrenzyCharges',
    'useEnduranceCharges',
    'buffOnslaught',
    'buffFortification',
    'conditionCritRecently',
    'conditionBeenHitRecently',
    'conditionBlockedRecently',
    'conditionConsumedCorpseRecently',
    'conditionUsedWarcryRecently',
    'conditionUsedWarcryInPast8Seconds',
  ].map((option) => config(option, false)),
  config('multiplierRage', 0),
  config('multiplierWarcryUsedRecently', 0),
  ...[1, 2, 3, 4, 5].map((slot) => flask(`Flask ${String(slot)}`)),
  MOLTEN_SHELL,
] as const;

describe('a temporary source', () => {
  it(
    'is printed with and without, the value without equals a build that has it off',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf(PERFORATE) });
        const off = await pob.made('change', { build_id: id, changes: ALL_OFF });

        const told = await defenceOf(pob, id);

        const [now, without] = [figuresOf(told.defence), figuresOf(told.all_off.without)];
        expect(wrongAmong(toldOutputs(PERFORATE), now)).toEqual([]);
        expect(wrongAmong(await pob.outputs(off, [...without.keys()]), without)).toEqual([]);
        expect(told.text).toMatch(
          /^Binding max hit: chaos 5,444; without the temporary sources: chaos 3,080\n/u,
        );
        expect(told.text).toContain('\n- Armour: 14,529; without the temporary sources: 5,825\n');
        for (const [source, change] of [
          ['[useEnduranceCharges]', config('useEnduranceCharges', false)],
          ['[conditionConsumedCorpseRecently]', config('conditionConsumedCorpseRecently', false)],
          ['[Flask 5]', flask('Flask 5')],
          ['[#8.1, gem 1]', MOLTEN_SHELL],
        ] as const) {
          expect(await wrongAlone(pob, { id, told, source, change }), source).toEqual([]);
        }
      });
    },
    2 * POB_MS,
  );

  it(
    'that is a charm equals the corpus case',
    async () => {
      await shared.withPob(async (pob) => {
        const id = await pob.made('load', { xml: xmlOf(STAGES) });

        const told = await defenceOf(pob, id);

        const charm = told.sources.find(({ name }) => name === 'Ruby Charm [Charm 1]');
        expect(charm?.temporary).toBe(true);
        const after = new Map(
          (charm?.moved ?? []).flatMap(({ name, after: end }) => rawOf(name, end.value)),
        );
        expect(new Set(after.keys())).toEqual(
          new Set(['FireMaximumHitTaken', 'FireResist', 'TotalEHP']),
        );
        expect(wrongAmong(toldOutputs(STAGES, 'Charm 1 off'), after)).toEqual([]);
      });
    },
    POB_MS,
  );
});
