# settings module

The one writer of `settings.json`. Optional: a failed register never blocks the start.

- `GET /settings` (token): `SettingsAnswer` from memory, no file read. One entry per section of the
  root's schema map, `daemon` first, then the modules in registry order. A section whose schema has
  no property is left out (`lifecycle`, `hub`). `schema` is the section's JSON Schema
  (`z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })`, built once at register), `null`
  when the conversion throws. `value` is the published section as stored, `{}` when absent.
- `PUT /settings/:section` (token): the body as sent goes to the store's `update`, so a default is never
  frozen into the file. Refusals: an unknown section 404 (a `Map` lookup, `__proto__` is a name),
  a content type other than `application/json` 415, a body over 65536 bytes 413, a body that is not
  a JSON object or fails the section's schema 400 with `details.path` and `details.issue`, a store
  refusal 500 `internal_error` with `details.code` (the published value unchanged). Ok answers
  `SettingsPutAnswer`, then `settings.changed` `{ section }` goes on the bus.
- Restart rule: `restartNeeded` is false for `price` (the price route reads `price.trade` per call)
  and true for every other section, which applies at the daemon's next start.
- One-writer rule: only this folder calls `settingsFile.update`. The root hands `update` to this
  module's context alone (every other module gets `{ read, schemas }`), and `writers.test.ts` scans
  `apps/daemon/src` for a call elsewhere. Before any module starts, `start/watch-defaults.ts` writes the old switch
  of the two watches once into an installation an older build made.
