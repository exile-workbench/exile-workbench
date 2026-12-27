// One read of the vision module's rig from the press to its answer, the lines of the open reward panel, and a list's rows in short: reading, answered, printedPanel, rowsOf. Test code only.
import type { VisionAnswer } from '@exile-workbench/contracts/vision';
import { expect, vi } from 'vitest';
import { DONE, printed, type VisionRig } from './vision.testkit.ts';

/** Starts one read and waits until its program runs. */
export const reading = async (rig: VisionRig, request: Parameters<VisionRig['ask']>[0] = {}) => {
  const before = rig.program.reads().length;
  const answer = rig.ask(request);
  await vi.waitFor(() => {
    expect(rig.program.reads()).toHaveLength(before + 1);
  });
  return { answer, program: rig.program.reads()[before] };
};

export const answered = async (
  rig: VisionRig,
  lines: readonly string[],
  request: Parameters<VisionRig['ask']>[0] = {},
): Promise<VisionAnswer> => {
  const { answer, program } = await reading(rig, request);
  program?.print(lines);
  return answer;
};

/** The open reward panel as the enlarged read gives it: the title, and the rows under it at their places. */
export const printedPanel = (rows: readonly string[]): readonly string[] => [
  ...[
    printed('Ruweshape Combimt10Yß', 401, 172),
    ...rows.map((text, i) => printed(text, 715 - text.length * 6, 229 + i * 63)),
  ].map((line) => line.replace(/\}$/u, ',"panel":true}')),
  DONE,
];

/** A list's rows as count, name and the worth or the reason of none. */
export const rowsOf = (answer: VisionAnswer) => {
  if (answer.kind !== 'list') {
    throw new Error(`no list: ${JSON.stringify(answer)}`);
  }
  return answer.rows.map(({ count, item }) => [
    count,
    item?.name ?? '?',
    item?.price?.stack?.total ?? item?.price?.chaos ?? item?.why ?? null,
  ]);
};
