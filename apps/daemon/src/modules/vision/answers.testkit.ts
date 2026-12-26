// One read of the vision module's rig from the press to its answer, and a list's rows in short: reading, answered, rowsOf. Test code only.
import type { VisionAnswer } from '@exile-workbench/contracts/vision';
import { expect, vi } from 'vitest';
import type { VisionRig } from './vision.testkit.ts';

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
