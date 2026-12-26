// ninjaExchangePath (S8 R1, S17 R1): the path and query of one poe.ninja PoE2 overview, an exchange type's or a unique
// type's stash item overview. The host is the transport's. The name keeps S8's (D-S17P-1).
import { isUniqueType, type LeagueId, type NinjaType } from '@exile-workbench/contracts';

const EXCHANGE_OVERVIEW_PATH = '/poe2/api/economy/exchange/current/overview';
const STASH_ITEM_OVERVIEW_PATH = '/poe2/api/economy/stash/current/item/overview';

/** `league` as poe.ninja writes it: `encodeURIComponent` with every `%20` as `+` (`league=Forbidden+Rites`). */
export const ninjaExchangePath = (league: LeagueId, type: NinjaType): string =>
  `${isUniqueType(type) ? STASH_ITEM_OVERVIEW_PATH : EXCHANGE_OVERVIEW_PATH}?league=${encodeURIComponent(league).replaceAll('%20', '+')}&type=${type}`;
