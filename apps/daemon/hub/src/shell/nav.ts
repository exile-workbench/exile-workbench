// navOf (S14 R21): the nav of the current game. Sections in HUB_SECTIONS order, each screen with a SCREENS entry in SCREENS line order, a screen hidden when its games lack the game, a section hidden when it shows none.
import {
  HUB_SECTIONS,
  type HubGame,
  type HubScreen,
  type HubSection,
} from '@exile-workbench/contracts';

/** A screen as GET /hub/screens answers it: with the module that registered it. */
export type RegisteredScreen = HubScreen & { readonly module: string };

export type NavSection = {
  readonly section: HubSection;
  readonly items: readonly RegisteredScreen[];
};

export const navOf = (
  screens: readonly RegisteredScreen[],
  order: readonly string[],
  game: HubGame,
): readonly NavSection[] => {
  const byId = new Map(screens.map((screen) => [screen.id, screen]));
  const shown = order.flatMap((id) => {
    const screen = byId.get(id);
    return screen !== undefined && screen.games.includes(game) ? [screen] : [];
  });
  return HUB_SECTIONS.flatMap((section) => {
    const items = shown.filter((screen) => screen.section === section);
    return items.length === 0 ? [] : [{ section, items }];
  });
};
