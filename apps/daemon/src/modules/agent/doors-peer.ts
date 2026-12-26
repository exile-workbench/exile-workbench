// S42 R2, S43 R2 (Adapter): the agent doors as the functions other modules of the daemon ask (`peers.agentDoors`). A door is the
// very object its route serves, behind the route's checks in the route's order, and answers its outcome before HTTP.
import { AgentBuildSiteQuerySchema } from '@exile-workbench/contracts';
import {
  readAgentBody,
  readAgentQuery,
  type AgentBodyDoor,
  type AgentDoor,
  type AgentDoorOutcome,
  type BuildSiteDoor,
  type runAgentPrice,
  type StrictRead,
} from '@exile-workbench/trade';
import type { z } from 'zod';
import type { Peers } from '../../define-module.ts';
import type { buildsDoorsOf } from './builds/route.ts';
import type { charactersDoorsOf } from './characters/route.ts';
import type { itemFiltersDoorOf } from './item-filters/route.ts';
import type { ninjaDoorOf } from './ninja/route.ts';
import { AGENT_SCOPE, peerOff, type AgentRouteParts } from './plugin.ts';
import type { priceDoorOf } from './price/route.ts';
import type { ratesDoorOf } from './rates/route.ts';
import type { searchDoorOf } from './search/route.ts';

type Run<R, A> = (request: R, signal: AbortSignal) => Promise<AgentDoorOutcome<A>>;

/** What the peer reads of a door; its route reads the answer's schemas too. */
type Door<N extends AgentDoor, R, A> = {
  readonly url: string;
  readonly door: N;
  readonly schema: z.ZodType<R>;
  readonly peer: string | null;
  readonly run: Run<R, A>;
};

/** The route's order: its module off, the strict read, then the run on the caller's signal and the module's stop. */
const asked =
  <R, A>(
    parts: Pick<AgentRouteParts, 'view' | 'signal'>,
    door: Pick<Door<AgentDoor, R, A>, 'url' | 'peer' | 'run'>,
    read: (request: R) => StrictRead<R>,
  ): Run<R, A> =>
  async (request, signal) => {
    const { peer, url } = door;
    if (peer !== null && peerOff(parts.view, peer)) {
      return { ok: false, failure: { kind: 'not-served', path: `${AGENT_SCOPE}${url}`, peer } };
    }
    const strict = read(request);
    return strict.ok
      ? door.run(strict.value, AbortSignal.any([signal, parts.signal]))
      : { ok: false, failure: strict.failure };
  };

/** A POST door. Its bounds (10 listings a page, the body's cap) are no types, so the request is read as the wire's. */
const bodyDoor = <R, A>(parts: AgentRouteParts, door: Door<AgentBodyDoor, R, A>): Run<R, A> =>
  asked(parts, door, (request) => readAgentBody(JSON.stringify(request), door.schema, door.door));

type QueryRequest = Readonly<Record<string, string | number | boolean | undefined>>;

const queryOf = (request: QueryRequest): string => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request)) {
    if (value !== undefined) {
      query.set(name, String(value));
    }
  }
  return query.toString();
};

/** A GET door: the request as its query. */
const queryDoor = <R extends QueryRequest, A>(
  parts: AgentRouteParts,
  door: Door<AgentDoor, R, A>,
): Run<R, A> =>
  asked(parts, door, (request) => readAgentQuery(queryOf(request), door.schema, door.door));

/** The ladder: the builds door reads its raw query itself, and answers from the store with nothing to wait for. */
const ladderDoor =
  (door: AgentDoors['builds']): NonNullable<Peers['agentDoors']>['ladder'] =>
  async (request) =>
    Promise.resolve(door.ask(queryOf(request)));

/** The link door: its refusals are its own, so a link past the wire's bounds is a `link-unknown` in the route's words. */
const linkDoor =
  (parts: AgentRouteParts, door: BuildSiteDoor): NonNullable<Peers['agentDoors']>['buildSite'] =>
  async (request, signal) => {
    const read = readAgentQuery(queryOf(request), AgentBuildSiteQuerySchema, 'build-site');
    return read.ok
      ? door(read.value.link, AbortSignal.any([signal, parts.signal]))
      : { ok: false, code: 'link-unknown', message: read.failure.text };
  };

type PriceRequest = Parameters<typeof runAgentPrice>[1];

/** A form request as the PoE2 wire, the one ask whose members and bounds cover both games' forms. */
const wireOf = ({
  form,
  purpose,
  build,
  maxAgeMinutes,
  excludeListingIds,
}: Extract<PriceRequest, { readonly form: unknown }>): object => ({
  ...(form.kind === 'itemText' ? { itemText: form.itemText } : { item: form.item }),
  purpose,
  build,
  maxAgeMinutes,
  excludeListingIds,
  game: 'poe2',
});

/** The price door also takes a built form (S42 R36): read by the wire's bounds, then handed on as it is. */
const priceDoor = (parts: AgentRouteParts, door: AgentDoors['price']) =>
  asked(parts, door, (request: PriceRequest): StrictRead<PriceRequest> => {
    const read = (body: object) => readAgentBody(JSON.stringify(body), door.schema, door.door);
    if (!('form' in request)) {
      return read(request);
    }
    const wire = read(wireOf(request));
    return wire.ok ? { ok: true, value: request } : wire;
  });

/** The module's doors, one object each: the route and the peer share its state. */
type AgentDoors = {
  readonly search: ReturnType<typeof searchDoorOf>;
  readonly price: ReturnType<typeof priceDoorOf>;
  readonly rates: ReturnType<typeof ratesDoorOf>;
  readonly ninja: ReturnType<typeof ninjaDoorOf>;
  readonly itemFilters: ReturnType<typeof itemFiltersDoorOf>;
  readonly character: ReturnType<typeof charactersDoorsOf>['one'];
  readonly characters: ReturnType<typeof charactersDoorsOf>['list'];
  readonly buildSite: BuildSiteDoor;
  readonly builds: ReturnType<typeof buildsDoorsOf>['list'];
};

/** `peers.agentDoors`: one line a door. */
export const agentDoorsOf = (
  parts: AgentRouteParts,
  doors: AgentDoors,
): NonNullable<Peers['agentDoors']> => ({
  search: bodyDoor(parts, doors.search),
  price: priceDoor(parts, doors.price),
  rates: queryDoor(parts, doors.rates),
  ninja: bodyDoor(parts, doors.ninja),
  itemFilters: bodyDoor(parts, doors.itemFilters),
  character: queryDoor(parts, doors.character),
  characters: queryDoor(parts, doors.characters),
  buildSite: linkDoor(parts, doors.buildSite),
  ladder: ladderDoor(doors.builds),
});
