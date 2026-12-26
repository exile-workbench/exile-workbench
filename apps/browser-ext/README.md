# @exile-workbench/browser-ext

The Exile Workbench browser extension (S32, ADR-0001, ADR-0010): one MV3 extension for PoE1 and PoE2,
built by WXT. Its source imports only `@exile-workbench/contracts`, `wxt` and its own files.

## With and without the program

On its own the extension opens a pobb.in item as a trade search. The league of each game is chosen in its popup:
the trade site's own lists, asked at most once a day, by the popup when it opens or by a click on pobb.in, the
current softcore trade league by default, typed by hand when a list cannot be read. A click waits 2 s at most for the
lists; with none ever read it opens in Standard and its message says how to choose. The poe.ninja prices and stash filters need Exile Workbench.

Paired with Exile Workbench, the program's leagues win, its request limits count every search, and the lists are
not asked.

## Build

    pnpm --filter @exile-workbench/browser-ext build

Output: `.output/chrome-mv3/` (gitignored, as WXT's generated `.wxt/`). `wxt.config.ts` sets
`webExt: { disabled: true }`: no WXT command opens a browser. There is no `dev` script.

## The headless Chromium for the e2e files (one explicit setup step)

The e2e files (`*.e2e.test.ts`) run in Playwright's bundled Chromium, headless, never the installed
Chrome or Edge. `pnpm install` downloads no browser: the `playwright` package has no install script.
Put the Chromium of the pinned Playwright on the machine once, and again after a Playwright upgrade:

    pnpm --filter @exile-workbench/browser-ext exec playwright install chromium

It lands in Playwright's shared cache (`%LOCALAPPDATA%\ms-playwright\chromium-<revision>`). No gate
leg runs this step. When that Chromium is absent, each e2e file skips with
`did not run: Playwright's Chromium is not installed at <path>`: a did-not-run, never a pass.

## Platform probe

`test/probe/` holds a plain MV3 stub and `platform.e2e.test.ts`, which records the Chrome facts S32
could not verify from the docs; the results are in `test/probe/probe-findings.md`.
