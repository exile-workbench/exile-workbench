// Ten listings of a search for both games' trade sites, and what a test reads of them in the page: json, tradeListings, ROWS,
// SEARCH_CLICK.
import type { FakeHandler } from '../fake-daemon.ts';

// With no limit headers both renderers hold themselves to one search in 5 s and refuse the next one ("Retry after 5 seconds").
const limits = {
  'x-rate-limit-policy': 'p',
  'x-rate-limit-rules': 'Account',
  'x-rate-limit-account': '5000:5:60',
  'x-rate-limit-account-state': '1:5:0',
} as const;

/** A route that answers the body as JSON, under a limit no test reaches. */
export const json =
  (body: unknown): FakeHandler =>
  () => ({ status: 200, body: JSON.stringify(body), headers: limits });

/** One listing as both trade sites answer it. */
export const listingOf = (id: string, seller: string, amount = 10) => ({
  id,
  listing: {
    indexed: '2026-12-19T10:00:00Z',
    account: { name: seller, lastCharacterName: id, online: {} },
    price: { type: '~price', amount, currency: 'divine' },
  },
  item: { ilvl: 79, rarity: 'Rare', w: 1, h: 1, explicitMods: [], properties: [], extended: {} },
});

/** Ten listings of a search, as both trade sites answer them, by route. */
export const tradeListings = () => {
  const ids = Array.from({ length: 10 }, (_, i) => `r${String(i)}`);
  const search = json({ id: 'q1', result: ids, total: ids.length });
  const fetch = json({ result: ids.map((id, i) => listingOf(id, `seller-${id}`, 10 + i)) });
  return {
    'POST /trade2/search/*': search,
    'GET /trade2/fetch/*': fetch,
    'POST /trade/search/*': search,
    'GET /trade/fetch/*': fetch,
  } as const;
};

export const ROWS = `[...document.querySelectorAll('#price-window .table-stripped tbody tr')].filter((r) => r.checkVisibility() && !r.textContent.includes('***'))`;

export const SEARCH_CLICK =
  "(() => { const b = [...document.querySelectorAll('#price-window button')].find((x) => x.textContent.trim() === 'Search'); b?.click(); return b !== undefined; })()";
