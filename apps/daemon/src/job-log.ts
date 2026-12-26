// The log of one game's job (S28): the module's logger, each line carrying the extra fields that name the game.
import type { BaseContext } from './define-module.ts';

type Fields = Readonly<Record<string, unknown>>;

export type JobLog = {
  readonly info: (fields: Fields) => void;
  readonly warn: (fields: Fields) => void;
};

export const jobLogOf = (ctx: Pick<BaseContext, 'logger'>, extra: Fields): JobLog => ({
  info: (fields) => {
    ctx.logger.info({ ...fields, ...extra });
  },
  warn: (fields) => {
    ctx.logger.warn({ ...fields, ...extra });
  },
});
