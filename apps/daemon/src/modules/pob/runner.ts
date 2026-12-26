// One command run for both faces of the pob module (S40 R23, R24): the answer, or the fault of a command that threw, with one log line either way.
import type { ApiError } from '@exile-workbench/contracts';
import type { PobRunAnswer, PobRunRequest } from '@exile-workbench/contracts/pob';
import type { FastifyBaseLogger } from 'fastify';
import type { BaseContext } from '../../define-module.ts';

/** What a face answers: the command's own answer or refusal, or the fault when it threw. */
export type Ran = PobRunAnswer | ApiError;

/** Never rejects. `gone` aborts when the caller left. */
export type RunPob = (
  command: string,
  args: PobRunRequest['args'],
  gone: AbortSignal,
) => Promise<Ran>;

type RunnerDeps = {
  readonly run: (
    command: string,
    args: PobRunRequest['args'],
    signal: AbortSignal,
  ) => Promise<PobRunAnswer>;
  readonly logger: Pick<FastifyBaseLogger, 'info' | 'error'>;
  readonly clock: Pick<BaseContext['clock'], 'monoMs'>;
};

// R22 has no code for a fault of ours: the run route answers it as a 500, a tool as its error.
const fault = (): ApiError => ({
  code: 'internal_error',
  message:
    'The command failed inside the daemon. Run it again. If it fails again, the line pob.run-failed in the daemon log (Hub, Logs) names the cause.',
});

// No line holds an argument: a path, a label or a build belongs to the caller.
export const createRunner =
  ({ run, logger, clock }: RunnerDeps): RunPob =>
  async (command, args, gone) => {
    const startedMs = clock.monoMs();
    const fieldsOf = (outcome: string) => ({
      command,
      outcome,
      tookMs: Math.round(clock.monoMs() - startedMs),
    });
    try {
      const answer = await run(command, args, gone);
      logger.info(fieldsOf(answer.ok ? 'answered' : answer.code), 'pob.run');
      return answer;
    } catch (error) {
      if (gone.aborted) {
        logger.info(fieldsOf('caller-left'), 'pob.run');
      } else {
        logger.error({ err: error, ...fieldsOf('failed') }, 'pob.run-failed');
      }
      return fault();
    }
  };
