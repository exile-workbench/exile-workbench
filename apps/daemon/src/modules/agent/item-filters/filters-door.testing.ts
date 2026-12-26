// Test kit of the item filters door's module tests (S34 R24): the real server over a game's GameData, an ask, and
// The tests' view of an answer. Test code only.
import { AgentItemFiltersAnswerSchema, type Game } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { onTestFinished } from 'vitest';
import type { DaemonModule } from '../../../define-module.ts';
import { serveAgent, type Served } from '../agent.testing.ts';
import { agentModule } from '../index.ts';

/** The real server whose agent module reads `game` with `loaded`; closed when the test ends. */
export const serveFilters = async (game: Game, loaded: GameData): Promise<Served> => {
  const agent: DaemonModule = {
    ...agentModule,
    start: async (ctx, raw) =>
      agentModule.start(
        {
          ...ctx,
          gameDataOf: (asked) =>
            asked === game ? { ok: true, value: loaded } : { ok: false, error: 'off' },
        },
        raw,
      ),
  };
  const s = await serveAgent({ agent });
  onTestFinished(async () => s.app.close());
  return s;
};

export const post = async (
  s: Served,
  body: unknown,
): Promise<{ status: number; body: unknown }> => {
  const answer = await s.call({
    method: 'POST',
    url: '/v1/agent/item/filters',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });
  return { status: answer.statusCode, body: answer.json() };
};

/** The tests' view of an answer: each line's filter ids and `hidden`, and the unmapped lines. */
export const familyView = (body: unknown) => {
  const answer = AgentItemFiltersAnswerSchema.parse(body);
  return {
    mapped: answer.stats.map((s) => [
      s.lines.join(' | '),
      s.filters.map((f) => f.id).join(', '),
      s.hidden ?? 'searched',
    ]),
    unmapped: answer.unmapped.map((u) => u.line),
  };
};
