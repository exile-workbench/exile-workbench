// S34 R8: the agent doors' archive appender: each door's line goes to its game's `agent/<door>` stream after the answer
// is built; a refused or failed append is counted and logged, never the caller's failure.
import type { AgentArchiveLine } from '@exile-workbench/trade';
import type { BaseContext } from '../../define-module.ts';

export type AgentArchive = {
  readonly append: (line: AgentArchiveLine) => void;
  /** How many lines did not reach the archive since start. */
  readonly failures: () => number;
};

type AgentArchiveDeps = {
  readonly storeFor: NonNullable<BaseContext['storeFor']>;
  /** The module's stop: a queued append is withdrawn at shutdown. */
  readonly signal: AbortSignal;
  readonly logger: { readonly error: (fields: object, msg: string) => void };
};

export const createAgentArchive = (deps: AgentArchiveDeps): AgentArchive => {
  const counted = { failures: 0 };
  const failed = (line: AgentArchiveLine, cause: string): void => {
    counted.failures += 1;
    deps.logger.error(
      { stream: line.stream, game: line.game, cause, archiveFailures: counted.failures },
      'agent archive line not written',
    );
  };
  const write = async (line: AgentArchiveLine): Promise<void> => {
    const store = deps.storeFor(line.game);
    if (!store.ok) {
      failed(line, store.error.code);
      return;
    }
    const { appendLine } = store.value.archive;
    if (appendLine === undefined) {
      failed(line, 'no line appender');
      return;
    }
    const appended = await appendLine(line.stream, line.line, deps.signal);
    if (!appended.ok) {
      failed(line, appended.error.cause);
    }
  };
  return {
    append: (line) => {
      write(line).catch(() => {
        failed(line, 'threw');
      });
    },
    failures: () => counted.failures,
  };
};
