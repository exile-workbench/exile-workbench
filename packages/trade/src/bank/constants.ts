// Every pacing constant of the bank (S2 spec `data` constants line and timer table). Each cites the old
// service line it mirrors (old-pricer `service-dotnet/src/Budget/`, read 25.10.2026) or the spec rule that set it.
// Header strings here are seeds and documentation, never configuration: the first answer's headers replace them (R7).

/** The daemon's own identity (S2 R21): the bank's default one, home (S27). */
export const OWN_ID = 'own';

/** Slack past a published period (R6). `Limits.cs:171`, 500 ms. */
export const DESYNC_PAD_MS = 500;

/** What the site's own rule named `self` is read as (R3), so it is never taken for ours. */
export const SITE_SELF_RULE = 'site-self';
/** The rule of a window we chose ourselves: no server clock, so no pad (R6, R8). `Limits.cs:176`. */
export const SELF_RULE = 'self';

/** Cold seed, 1 per 5000 ms (R7). `Limits.cs:193-195`, the upstream client's common.ts:37-47. */
export const COLD_SEED_MAX = 1;
export const COLD_SEED_PERIOD_MS = 5000;
export const COLD_SEED_TIMEOUT_MS = 5000;

/** A background job waiting longer is refused (R15). `Limits.cs:202`, upstream preventQueueCreation. */
export const BACKGROUND_REFUSAL_MS = 1500;

/** Click and agent wait bound and deadline (R17). `Limiter.cs:491`, deadline new in S2 Q3 (25.10.2026). */
export const WAIT_BOUND_MS = 30000;

/** The longest gate (R12, R13, R23): the longest window GGG published, 21600 s. `Limiter.cs:477`. */
export const GATE_CEILING_MS = 21600000;

/** R12 fallback floor when Retry-After and the tier term are both 0. S2 R12, model ADV C (25.10.2026). */
export const GATE_FALLBACK_MIN_MS = 60000;

/** Background search ceiling, 8 per rolling hour per identity (R16). `Limits.cs:219-223`. */
export const BACKGROUND_SEARCHES_PER_HOUR = 8;
export const BACKGROUND_WINDOW_MS = 3600000;

/** Of those 8, kept for the reserved origins (R34). */
export const BACKGROUND_SEARCHES_RESERVED = 1;

/** Agent and background reserve on the shortest window (R10). `Limits.cs:184`. */
export const RESERVE_BURST_SLOTS = 2;

/** Agent and background reserve on the longest window, a fraction of max (R10). `Limits.cs:186`. */
export const RESERVE_LONG_FRACTION = 0.1;

/** Headroom on every window but the shortest (R10). `Limits.cs:244`, the 28.9 h soak of 21.08.2026. */
export const SUSTAINED_HEADROOM = 1;

/** Foreign spend horizons, hourly term and burst term (R10). `Limits.cs:257`, `Limits.cs:279` (02.09.2026). */
export const FOREIGN_WINDOW_MS = 3600000;
export const FOREIGN_BURST_WINDOW_MS = 600000;

/** Cap on the foreign reserve, a fraction of max (R10). `Limits.cs:288`. */
export const FOREIGN_RESERVE_CAP_FRACTION = 0.3;

/** "You were rate limited" (R3, R12). `Limits.cs:367`. */
export const TOO_MANY_REQUESTS = 429;

/** Spend horizon of the status (R30): the outer tier, 6 h. `Limits.cs:206`. */
export const SPEND_WINDOW_MS = 21600000;

/** Incident horizon of the status (R30). S2 R30 (25.10.2026). The ring size is contracts' MAX_BANK_INCIDENTS. */
export const INCIDENT_HORIZON_MS = 86400000;

/** retryAfter of a `history` acquire with no account (R9). S2 R9, Q3 (25.10.2026). */
export const NO_ACCOUNT_RETRY_MS = 3600000;

/** retryAfter of a background acquire, poe.ninja's apart, while `background.enabled` is false (R31). S2 R31 (25.10.2026). */
export const BACKGROUND_OFF_RETRY_MS = 3600000;

/** `snapshot-unread` retryAfter and the store re-read period (R24). S2 R24 (25.10.2026). */
export const SNAPSHOT_UNREAD_RETRY_MS = 5000;

/** One putDurable attempt's monotonic timeout and the pass resolution bound, two attempts (R24). S2 R24 (25.10.2026). */
export const PUT_DURABLE_ATTEMPT_TIMEOUT_MS = 250;
export const PASS_RESOLUTION_BOUND_MS = 500;

/** What a door answers to wait after a transport that was not ready sent nothing (S34 R6). */
export const NOT_SENT_RETRY_MS = 5000;

/** Restore clamp of every saved span, 30 days (R23). `PacingSnapshot.cs:148-423`. */
export const MAX_RESTORED_SPAN_MS = 2592000000;

/** Body cap of `/bank/observe` and `/bank/grant` (R21). `BankRoutes.cs:36-205`. */
export const BANK_ROUTE_BODY_CAP_BYTES = 65536;

/** The pump never wakes sooner than this (timer table). S2 timer table (25.10.2026). */
export const MIN_PUMP_WAKE_MS = 1;

/** Measured `backend-item-request-limit` rows, a seed GGG replaces (R7). `Limits.cs:342-348`, live 12.09.2026. */
export const STASH_ITEMS_SEED = [
  { rule: 'Account', max: 30, periodMs: 60000, timeoutMs: 60000 },
  { rule: 'Account', max: 100, periodMs: 1800000, timeoutMs: 600000 },
  { rule: 'Ip', max: 45, periodMs: 60000, timeoutMs: 120000 },
  { rule: 'Ip', max: 180, periodMs: 1800000, timeoutMs: 600000 },
] as const;

/** Measured `backend-character-request-limit` rows, a seed GGG replaces (R7). `Limits.cs:357-363`, live 17.09.2026. */
export const CHARACTER_SEED = [
  { rule: 'Account', max: 10, periodMs: 60000, timeoutMs: 60000 },
  { rule: 'Account', max: 50, periodMs: 1800000, timeoutMs: 600000 },
  { rule: 'Ip', max: 30, periodMs: 60000, timeoutMs: 120000 },
  { rule: 'Ip', max: 120, periodMs: 1800000, timeoutMs: 600000 },
] as const;

/** poe.ninja courtesy window, ours, 4 per minute (R8). `Limits.cs:303-304`, unverified: ninja sends no headers. */
export const NINJA_WINDOWS = [{ rule: 'self', max: 4, periodMs: 60000, timeoutMs: 60000 }] as const;

/** poe.ninja builds API courtesy window, ours, 20 per minute (R8). `Limits.cs:313-314`. */
export const NINJA_BUILDS_WINDOWS = [
  { rule: 'self', max: 20, periodMs: 60000, timeoutMs: 60000 },
] as const;

/** CDN windows, ours, half of the measured safe rate (R8). `Limits.cs:327-331`, probe 02.09.2026. */
export const CDN_WINDOWS = [
  { rule: 'self', max: 4, periodMs: 1000, timeoutMs: 1000 },
  { rule: 'self', max: 120, periodMs: 60000, timeoutMs: 60000 },
] as const;

/** Trace ids of unobserved grants kept per identity and family, oldest dropped: route grants are observed outside and never take one. Ours, not a pacing value. */
export const TRACE_IDS_KEPT_PER_FAMILY = 32;
/** Origins whose trace ids an identity keeps, oldest dropped: a local caller may name any origin (review round 3). Ours. */
export const TRACE_ORIGINS_KEPT = 64;
