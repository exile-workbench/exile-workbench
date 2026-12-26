# bank module

The daemon side of the S2 trade bank. Logic lives in `@exile-workbench/trade`, this folder wires it.

- One bank for every identity of `ctx.trade.transports` . With no transport (before S3) it serves the default identity
  `{ id: 'own', account: null, exit: 'direct' }`.
- Rows go to S5's meta through `store-adapter.ts`: `bank_snapshot:<identity>`,
  `bank_history:<account>` and `bank_snapshot_rejected:<identity>` through `putDurable`,
  `bank_incidents:<identity>` through the coalesced `put`. A `meta.get` error keeps the bank
  `snapshot-unread` (R24), never an absent row.
- Settings: `background.enabled` (default false, R31; it never holds poe.ninja's `ninja` family), read once at register. The module never calls
  the bank's `setBackgroundEnabled`: a changed setting takes a daemon restart until S5 has a settings
  change notice.
- The bank's status reaches `/status` through the `bankStatus` peer.
- Stop order: the root runs module stops before the store closes, so the bank's stop save lands
  (X18, S5 R18).
