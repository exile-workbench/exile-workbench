# S32 platform probe findings (Task 3, W10)

Run on 09.12.2026, headless only, by `pnpm vitest run apps/browser-ext/test/probe` (5 tests passed). Stub in `stub-ext/`
(`permissions: ['webRequest']`, host permissions `https://www.pathofexile.com/api/trade/*`, `https://www.pathofexile.com/trade/*`,
`http://127.0.0.1/*`, `externally_connectable` `http://127.0.0.1/*`). The GGG host is mapped to the probe's own HTTPS server on
127.0.0.1 (`--host-resolver-rules`); no request left the machine.

Browsers: Playwright 1.65.2's Chromium 159.0.8154.6 (`ms-playwright\chromium-1255`), launched exactly as S32 R19; branded
Chrome 158.0.8127.108 and Edge 156.0.4314.42 started as `apps/daemon/test/hub-browser.ts` does (`--headless=new`, temp profile,
CDP port 0) plus `--disable-extensions-except` and `--load-extension`, read over CDP `/json/list`.

The branded half ran once, on 09.12.2026; its test and `branded-browser.ts` were removed on the same day (review W2: S32 R19
forbids an installed Chrome or Edge in a test). The two branded rows below are that run's record, not a repeatable probe.

| Fact                                                        | What was run                                                          | Observed                                                                        | Assumption                    | Consequence                                                                 |
| ----------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------- |
| Extension loads headless (Chromium)                         | R19's launch with the stub                                            | worker `chrome-extension://<32 a-p>/worker.js` up, `chrome.runtime.id` a string | A-S32-6 holds                 | R19 stands                                                                  |
| Origin on GET from the worker                               | worker `fetch` (run in the worker over CDP) to a loopback echo server | absent                                                                          | A-S32-1 holds                 | R10 as written                                                              |
| Origin on POST from the worker                              | same, POST with a body                                                | `chrome-extension://<stub id>` exactly                                          | A-S32-1 holds                 | R10 as written; no `null`, no offscreen fallback                            |
| externally_connectable without a port                       | page on `http://127.0.0.1:<random port>` sends to the stub            | reached; `sender.origin` = `http://127.0.0.1:<that port>`                       | A-S32-2 holds                 | D-S32-4 and R2 stand, port 0 works                                          |
| Control: same page on localhost (stub lists only 127.0.0.1) | `http://localhost:<port>/`                                            | no `chrome.runtime.sendMessage` on the page                                     | -                             | matching is per host; R2's localhost entry is needed for a Hub on localhost |
| webRequest sees the trade page's API answer                 | mapped `/trade/x` page POSTs `/api/trade/search/x`                    | seen: 200, initiator `https://www.pathofexile.com`, `x-rate-limit-*` headers    | A-S32-3 holds                 | R11 stands, no widening                                                     |
| Initiator page outside `/trade/*`                           | mapped `/elsewhere` POSTs `/api/trade/search/y`                       | seen                                                                            | -                             | the initiator check is origin-only                                          |
| Path in host_permissions                                    | `/other`, favicon, page loads under an `<all_urls>` listener          | all seen                                                                        | R2 open point                 | host-wide grant; R2 already allows it                                       |
| Path in the event filter                                    | listener with `urls: ['https://www.pathofexile.com/api/trade/*']`     | only the two API answers                                                        | -                             | R11's filter limits by path                                                 |
| Branded Chrome loads unpacked                               | Chrome 158, flags above                                               | stub absent (only component extensions)                                         | branded half of A-S32-6 holds | keep Playwright                                                             |
| Branded Edge loads unpacked                                 | Edge 156, flags above                                                 | stub worker present                                                             | -                             | Edge would work; not taken (R19, scope.out)                                 |

Not probed: Origin of a fetch started by a real extension event (the probe used CDP evaluate in the worker), a worker stopped
idle (the CDP attach keeps it alive), the user's own Chrome (L16).
