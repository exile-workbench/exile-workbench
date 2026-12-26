// The command `outfit`: the best set of found items for one budget, every set measured whole, and the order to buy it in. The work is a held run: the bank and the engines take minutes.
import { DivineSchema, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { Refusal } from '../answers/answer.ts';
import { basisOf, type Basis } from '../answers/basis.ts';
import type { FileNote, PobBuild } from '../builds/build.ts';
import { createOutfit } from '../market/outfit/outfit.ts';
import { outfitData, outfitRows } from '../market/outfit/text.ts';
import type { Outfit, OutfitAsk } from '../market/outfit/types.ts';
import { BySchema } from '../measure/score.ts';
import { configOptions } from './ask-engine.ts';
import { buildIdArgument, command, type Call, type Command } from './command.ts';
import { fileNote, fileNoteRows, heldBuild } from './held-build.ts';
import { answerOfRun, isOwn, throwDefect, waitArgument, type RunText } from './held-run.ts';
import { upgradeParts } from './market-parts.ts';
import {
  headTeller,
  marketHead,
  MARKET_LIMIT,
  marketRefused,
  nothingReady,
  refusedWhole,
  standsText,
  type Context,
} from './market-run.ts';
import { answerOnBasis } from './measured-answer.ts';

const TOP = 3;
const MAX_TOP = 5;
const MAX_SLOTS = 30;
const MAX_HOLDS = 20;

/** One look at the run: what is ready, and what its numbers stand on. */
type Ready = { readonly answer: Outfit; readonly basis: Basis; readonly file: FileNote };

type Asked = OutfitAsk & { readonly build: PobBuild };

const searched = async (
  ask: Asked,
  call: Call,
  { open, report, step }: Context,
): Promise<Result<Ready, Refusal>> => {
  const { build } = ask;
  const options = await configOptions(build, call);
  if (!options.ok) {
    return options;
  }
  const file = await fileNote(build, call);
  if (!file.ok) {
    return file;
  }
  const readyOf = (answer: Outfit): Ready => ({
    answer,
    basis: basisOf(build, answer.found.base.facts, call.versions[build.game]),
    file: file.value,
  });
  const tell = headTeller<Ready>(open);
  // A set holds every output that moved: the run keeps the names, the head has what is answered.
  const onRow = ({ name }: { readonly name: string }): void => {
    report({ name });
  };
  const done = await createOutfit(upgradeParts({ build, options: options.value, onRow }, call))(
    ask,
    {
      ...{ signal: call.signal, step, wait: tell.wait },
      report: (soFar) => {
        tell.ready(readyOf(soFar));
      },
    },
  );
  if (!done.ok) {
    return done;
  }
  const refusal = refusedWhole(done.value.found);
  return refusal === null
    ? { ok: true, value: readyOf(done.value) }
    : { ok: false, error: marketRefused('Nothing was searched', refusal) };
};

/** A run of `outfit` at any moment of it. */
export const outfitRunText =
  ({ market: { site, nowMs }, clock }: Pick<Call, 'market' | 'clock'>): RunText =>
  (run) => {
    throwDefect(run);
    const { ready: soFar, wait } = marketHead<Ready>(run);
    const end =
      run.result?.ok === true
        ? z.custom<Result<Ready, Refusal>>(isOwn, 'the end of outfit').parse(run.result.value)
        : null;
    if (end !== null && !end.ok) {
      return end;
    }
    const ready = end?.value ?? soFar;
    const stands = standsText(run, wait, clock.monoMs());
    if (ready === null) {
      return nothingReady(run, stands);
    }
    const { answer, basis, file } = ready;
    const parts = { site, nowMs: nowMs() };
    return answerOnBasis([...outfitRows(answer, parts, stands), '', ...fileNoteRows(file)], {
      basis,
      more: 'ask again with a smaller `top`, or for fewer slots',
      data: {
        ...{ run_id: run.runId, state: run.state, steps: run.steps },
        ...outfitData(answer),
        ...{ file, basis },
      },
    });
  };

export const outfitCommand: Command = command({
  name: 'outfit',
  purpose:
    'Finds the best set of items for one budget: it searches the trade site for several slots of a held build, puts the found items together and measures every set whole in Path of Building. Use it for "what do I buy for 10 divine", and `upgrades` for a single slot. It returns the best set and a clearly cheaper one with their items, prices, handles, gains and losses, and the order to buy the best one in. No set breaks what holds now: requirements, Spirit, resistances at their cap and every `hold`. It takes minutes: past `wait_s` it answers what is ready with a `run_id` for `run`. It costs at most 36 searches. Not every combination is measured, so a better set is possible, and it advises no purchase.',
  args: z.strictObject({
    build_id: buildIdArgument(),
    budget: z
      .number()
      .positive()
      .max(1_000_000)
      .describe('What the whole set may cost in divine, all its items together'),
    slots: z
      .array(z.string().min(1).max(64))
      .min(1)
      .max(MAX_SLOTS)
      .optional()
      .describe(
        "The slots to search for by Path of Building's names, for example Ring 1, Body Armour or Squire Gloves. Without it: every slot `upgrades` searches with `all`, and those the Squire wears when the build lives by his damage",
      ),
    by: BySchema.optional(),
    hold: z
      .array(
        z.strictObject({
          stat: z
            .string()
            .min(1)
            .max(200)
            .describe("An output by Path of Building's name, as `stats` prints it"),
          least: z.number().describe('The least it may be with the set on'),
        }),
      )
      .min(1)
      .max(MAX_HOLDS)
      .optional()
      .describe(
        'Floors every answered set has to keep, for example {"stat": "Life", "least": 2000}. Resistances at their cap are kept without it',
      ),
    later: z
      .literal(true)
      .optional()
      .describe('true = items that cannot be worn yet are let into a set too'),
    top: z.int().min(1).max(MAX_TOP).default(TOP).describe('How many sets the answer shows'),
    wait_s: waitArgument(),
  }),
  run: async (args, call) => {
    const { build_id: id, budget, slots, by, hold = [], later, top, wait_s: waitS } = args;
    const build = await heldBuild(id, call);
    if (!build.ok) {
      return build;
    }
    const ask: Asked = {
      ...{ build: build.value, hold, top, later: later === true },
      ...{ budget: DivineSchema.parse(budget), slots: slots ?? null },
      ...(by === undefined ? {} : { by }),
    };
    return answerOfRun(
      {
        ...{ command: 'outfit', args, limit: MARKET_LIMIT },
        work: async (context) =>
          searched(ask, { ...call, signal: context.signal, runId: context.runId }, context),
      },
      {
        ...{ waitS, rows: top, text: outfitRunText(call) },
        // A state is a whole set of someone's items: the log keeps none of them.
        ...{ build: build.value, measuredOf: () => null },
      },
      call,
    );
  },
});
