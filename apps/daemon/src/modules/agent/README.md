# agent

The old PoB client's doors (S34, S35) under `/v1`, in one Fastify scope (`plugin.ts`) behind the root's Host, Origin and
`X-APT-Token` guards (`http/guards.ts`, unedited; they run `onRequest`, before any body is read).

- The scope removes the parent's body parsers and adds one `application/json` parser that hands the raw text on; each
  door reads it strictly (`readAgentBody`, `readAgentQuery`). Fastify's body errors answer R3's texts, any other thrown
  error `{ ok: false, error: "internal error" }` (logged, never echoed), an unknown `/v1` url the door's 404.
- A door whose peer module's row is not `ready` answers 503 `<path> is not served: <peer> is off` (R1).
- `GET /v1/status` = the status module's one Status plus `config.league` and `agent` (R10, D-S34-5: no egress list).
- The hour counters live here; wave-1 doors call `parts.searches.add()` and `parts.fetches.add()`.
- Optional: a failed register never stops the start (R1). Tables: `agent_searches`, `agent_characters` (migrations).

The doors: `search/route.ts` (S34-B), `price/route.ts` (S34-C), `rates/route.ts`, `ninja/route.ts`,
`item-filters/route.ts` (S34-D), `characters/route.ts` (S35-A), `builds/route.ts` (S35-B), `build-site/route.ts`
(S43 R15); every one is built.

All but the builds summary are also the peer `agentDoors` (S42 R2, S43 R2, `doors-peer.ts`): `(request, signal)` to the
door's outcome before HTTP. `index.ts` builds each door once and hands the same object to its route and to the peer, so
both share the flight, the hour counters, the deadline and the archive line. A refusal becomes a status and a text
through `toAgentAnswer`. A new door is one `xDoorOf(parts)`, one line in `agentDoorsOf` and one in `Peers.agentDoors`.

Two of them answer the peer in another form:

- `ladder` (the builds list): a refusal is `{ ok: false, answer: { status, headers, body } }`, because a store error is a
  500 no `AgentFailure` has.
- `buildSite`: the body of the route, `{ ok: false, code, message, retryAfterS? }`. The route's statuses: `link-unknown`
  400, `needs-browser` 403, `not-found` 404, `site-wait` 429 with `Retry-After`, `site-down` and `not-a-build` 502, `off` 503.

`GET /v1/agent/build-site?link=` (`build-doors.ts`) reads the build behind a link of the sites of `packages/trade/src/build-sites`
through `ctx.trade.buildSite`, guarded, with the name and version alone as User-Agent. With no e-mail as the trade
contact there is no transport and the door is `off`. One request a host at a time, 2 s apart; a 429 is kept in the PoE2
store's meta (`build_site_wait:<host>`) over a restart. Every request leaves one line in that store's
`agent/build-site` stream: the site, the id without its author, the status (null = no answer) and the size, never the code.
