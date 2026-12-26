// Main's My Market routes (S20 R30): `GET /ew/my-market` and `GET /ew/my-market/items` name the daemon's two stored reads of the user's PoE2 listings. Any other query is refused here, so the widget can reach no route that sends a trade request.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { MyMarketPart } from './daemon-client/client.ts';

/** The daemon read each path stands for, null for any other path. */
export const myMarketPartOf = (path: string): MyMarketPart | null => {
  switch (path) {
    case '/ew/my-market':
      return 'rows';
    case '/ew/my-market/items':
      return 'items';
    default:
      return null;
  }
};

const QuerySchema = z.strictObject({ game: z.literal('poe2'), league: LeagueIdSchema });

/** The league of a request's `?game=poe2&league=<L>`, null for any other query. */
export const myMarketLeagueOf = (url: string): string | null => {
  const mark = url.indexOf('?');
  const query = new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1));
  const parsed = QuerySchema.safeParse(Object.fromEntries(query));
  return parsed.success ? parsed.data.league : null;
};
