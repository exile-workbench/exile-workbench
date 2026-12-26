// S6 R14 amendment (11.12.2026): every patches/ee2 file classified. The daemon's EE2 core bundle applies the parser
// patches; the overlay-only ones change the overlay's UI, settings or trade window and stay out of the daemon (its own
// query builder, league and config: S4, S6 R14). A patch in neither list fails ee2-patches.test.ts.

/** Patches the daemon's parse and presets take, in apply order. */
export const EE2_DAEMON_PATCHES = [
  // The property rows of a 1.0 item: physical dps of every class that rolls it, the global Spirit line, minimums the item itself meets.
  '0012-item-property-rows.patch',
  // Lines of a 1.0 copy EE2 reads wrong: all Attributes on a unique weapon, a waystone that opens with Monster Level.
  '0013-item-line-reading.patch',
] as const;

/** Patches of the overlay alone, each with what keeps it out of the daemon. */
export const EE2_OVERLAY_ONLY_PATCHES = {
  '0001-mount-panel.patch': 'the price panel mounted in CheckedItem.vue (UI)',
  '0002-securable.patch':
    "EE2's own trade window bodies and listing radios; the daemon writes its own body (S4)",
  '0003-quick-price.patch': 'the quick-price widget, its settings and hotkey (UI)',
  '0004-currency-titles.patch': 'currency titles on icons (UI)',
  '0005-trade-data-retry.patch': 'the trade-data retry; the daemon stubs TradeData (S6 R14)',
  '0006-english-only.patch': "the overlay's stored language; the daemon runs init('en') (S6 R14)",
  '0007-first-league.patch': "the overlay's league pick; the daemon reads its own league",
  '0008-search-on-click.patch': "the trade window's search on click (UI)",
  '0009-bank-rate-limits.patch': 'the rate-limit popup (UI)',
  '0010-league-follows-daemon.patch': "the overlay's league list refresh (UI)",
  '0014-price-window.patch':
    'the price card in a low window, one Trade tab, the empty search and the settings title (UI)',
  '0015-price-window-use.patch':
    'the filters by key and mouse, the focus, the leagues box and the trade errors (UI)',
  '0016-deadly-search.patch': "the stash search of the build's deadly modifiers (UI)",
} as const;
