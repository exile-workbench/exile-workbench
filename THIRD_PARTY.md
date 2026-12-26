# Third-party parts

Written by `node scripts/third-party.mjs`; never edited by hand. Exile Workbench itself is MIT (LICENSE).

## Programs

| Name | Licence | Use |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) | MIT and its bundled parts (node.txt) | the daemon runs on it |
| [Electron, with Chromium](https://github.com/electron/electron/blob/main/LICENSE) | MIT; Chromium: LICENSES.chromium.html | the overlay runs on it |
| [libuiohook](https://github.com/kwhat/libuiohook) | LGPL-3.0-or-later (lgpl-3.0.txt, gpl-3.0.txt) | inside uiohook-napi |
| [SQLite](https://www.sqlite.org/copyright.html) | public domain | inside better-sqlite3 and ew-backup.exe |
| [Velopack](https://github.com/velopack/velopack/blob/master/LICENSE) | MIT (velopack.txt) | Update.exe and the installer |

## Vendored projects

| Name | Licence | Use |
| --- | --- | --- |
| [vendor/apt](https://github.com/SnosMe/awakened-poe-trade) | MIT | Awakened PoE Trade: the overlay program and its PoE1 pages, patched by patches/apt |
| [vendor/ee2](https://github.com/Kvan7/Exiled-Exchange-2) | MIT | Exiled Exchange 2: the PoE2 pages, patched by patches/ee2 |
| [vendor/pob1](https://github.com/PathOfBuildingCommunity/PathOfBuilding) | MIT | Path of Building: PoE1 tables and the engine of a copy built from source; the installer holds no engine |
| [vendor/pob2](https://github.com/exile-workbench/PathOfBuilding-PoE2) | MIT | our fork, branch ew, of Path of Building PoE2 (https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2): PoE2 tables and the engine of a copy built from source; the installer holds no engine |

## Fonts

| Name | Licence | Use |
| --- | --- | --- |
| [Philosopher](https://github.com/google/fonts/blob/main/ofl/philosopher/OFL.txt) | OFL-1.1 | Cyrillic letters in the overlay, from the package @fontsource/philosopher |
| [Exo 2](https://github.com/NDISCOVER/Exo-2.0) | OFL-1.1 (exo2.txt) | the vendored renderers |
| [Font Awesome Free](https://fontawesome.com/license/free) | CC-BY-4.0, OFL-1.1 and MIT | icons, from the package @fortawesome/fontawesome-free |
| [Fontin](https://www.exljbris.com/eula.html) | exljbris free licence, which forbids distribution | Latin letters in the vendored renderers |
| [Friz Quadrata (not shipped)](https://www.paratype.com/eula) | commercial (ParaType, ITC) | a file of both upstream repositories; our patches load Philosopher in its place |

## Game data

| Name | Licence | Use |
| --- | --- | --- |
| [Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding) | MIT; the content is by Grinding Gear Games | PoE1 modifiers and bases, joined with the stat table of Awakened PoE Trade |
| [Path of Building PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) | MIT; the content is by Grinding Gear Games | PoE2 modifiers and bases, joined with the tables of Exiled Exchange 2 |
| [The trade site and the RePoE fork](https://github.com/repoe-fork/repoe) | the exporter is MIT; no licence given; the content is by Grinding Gear Games | the PoE2 items and stats Exiled Exchange 2 lacks |
| [The trade site](https://www.grindinggear.com/) | no licence given; the content is by Grinding Gear Games | the stat and name lists of the browser extension |
| [The RePoE fork and the game client](https://github.com/repoe-fork/repoe) | the exporter is MIT, Copyright (c) 2016 brather1ng; no licence given; the content is by Grinding Gear Games | the PoE1 items of the browser extension: the export of the fork and tables of the installed client |

## npm packages

| Name | Version | Licence |
| --- | --- | --- |
| [@alloc/quick-lru](https://www.npmjs.com/package/@alloc/quick-lru/v/5.3.0) | 5.3.0 | MIT |
| [@babel/helper-string-parser](https://www.npmjs.com/package/@babel/helper-string-parser/v/7.29.11) | 7.29.11 | MIT |
| [@babel/helper-validator-identifier](https://www.npmjs.com/package/@babel/helper-validator-identifier/v/7.29.7) | 7.29.7 | MIT |
| [@babel/parser](https://www.npmjs.com/package/@babel/parser/v/7.29.11) | 7.29.11 | MIT |
| [@babel/types](https://www.npmjs.com/package/@babel/types/v/7.29.11) | 7.29.11 | MIT |
| [@duckdb/node-api](https://www.npmjs.com/package/@duckdb/node-api/v/2.0.0-r.1) | 2.0.0-r.1 | MIT |
| [@duckdb/node-bindings](https://www.npmjs.com/package/@duckdb/node-bindings/v/2.0.0-r.1) | 2.0.0-r.1 | MIT |
| [@duckdb/node-bindings-win32-x64](https://www.npmjs.com/package/@duckdb/node-bindings-win32-x64/v/2.0.0-r.1) | 2.0.0-r.1 | MIT |
| [@fastify/ajv-compiler](https://www.npmjs.com/package/@fastify/ajv-compiler/v/4.0.7) | 4.0.7 | MIT |
| [@fastify/deepmerge](https://www.npmjs.com/package/@fastify/deepmerge/v/3.2.4) | 3.2.4 | MIT |
| [@fastify/error](https://www.npmjs.com/package/@fastify/error/v/4.2.1) | 4.2.1 | MIT |
| [@fastify/fast-json-stringify-compiler](https://www.npmjs.com/package/@fastify/fast-json-stringify-compiler/v/5.1.1) | 5.1.1 | MIT |
| [@fastify/forwarded](https://www.npmjs.com/package/@fastify/forwarded/v/3.1.2) | 3.1.2 | MIT |
| [@fastify/merge-json-schemas](https://www.npmjs.com/package/@fastify/merge-json-schemas/v/0.2.2) | 0.2.2 | MIT |
| [@fastify/proxy-addr](https://www.npmjs.com/package/@fastify/proxy-addr/v/5.1.2) | 5.1.2 | MIT |
| [@fastify/type-provider-zod](https://www.npmjs.com/package/@fastify/type-provider-zod/v/1.0.3) | 1.0.3 | MIT |
| [@fastify/websocket](https://www.npmjs.com/package/@fastify/websocket/v/11.3.4) | 11.3.4 | MIT |
| [@floating-ui/core](https://www.npmjs.com/package/@floating-ui/core/v/1.8.0) | 1.8.0 | MIT |
| [@floating-ui/dom](https://www.npmjs.com/package/@floating-ui/dom/v/1.8.0) | 1.8.0 | MIT |
| [@floating-ui/utils](https://www.npmjs.com/package/@floating-ui/utils/v/0.2.12) | 0.2.12 | MIT |
| [@floating-ui/vue](https://www.npmjs.com/package/@floating-ui/vue/v/2.0.1) | 2.0.1 | MIT |
| [@fontsource/philosopher](https://www.npmjs.com/package/@fontsource/philosopher/v/5.3.1) | 5.3.1 | OFL-1.1 |
| [@fortawesome/fontawesome-free](https://www.npmjs.com/package/@fortawesome/fontawesome-free/v/6.7.2) | 6.7.2 | (CC-BY-4.0 AND OFL-1.1 AND MIT) |
| [@hono/node-server](https://www.npmjs.com/package/@hono/node-server/v/2.1.11) | 2.1.11 | MIT |
| [@internationalized/date](https://www.npmjs.com/package/@internationalized/date/v/3.12.4) | 3.12.4 | Apache-2.0 |
| [@internationalized/number](https://www.npmjs.com/package/@internationalized/number/v/3.6.9) | 3.6.9 | Apache-2.0 |
| [@intlify/core-base](https://www.npmjs.com/package/@intlify/core-base/v/11.4.25) | 11.4.25 | MIT |
| [@intlify/devtools-types](https://www.npmjs.com/package/@intlify/devtools-types/v/11.4.25) | 11.4.25 | MIT |
| [@intlify/message-compiler](https://www.npmjs.com/package/@intlify/message-compiler/v/11.4.25) | 11.4.25 | MIT |
| [@intlify/shared](https://www.npmjs.com/package/@intlify/shared/v/11.4.25) | 11.4.25 | MIT |
| [@jridgewell/gen-mapping](https://www.npmjs.com/package/@jridgewell/gen-mapping/v/0.3.13) | 0.3.13 | MIT |
| [@jridgewell/resolve-uri](https://www.npmjs.com/package/@jridgewell/resolve-uri/v/3.1.2) | 3.1.2 | MIT |
| [@jridgewell/sourcemap-codec](https://www.npmjs.com/package/@jridgewell/sourcemap-codec/v/1.6.0) | 1.6.0 | MIT |
| [@jridgewell/trace-mapping](https://www.npmjs.com/package/@jridgewell/trace-mapping/v/0.3.31) | 0.3.31 | MIT |
| [@koromix/koffi-win32-x64](https://www.npmjs.com/package/@koromix/koffi-win32-x64/v/3.3.4) | 3.3.4 | MIT |
| [@modelcontextprotocol/core](https://www.npmjs.com/package/@modelcontextprotocol/core/v/2.5.0) | 2.5.0 | Apache-2.0 |
| [@modelcontextprotocol/node](https://www.npmjs.com/package/@modelcontextprotocol/node/v/2.1.2) | 2.1.2 | Apache-2.0 |
| [@modelcontextprotocol/server](https://www.npmjs.com/package/@modelcontextprotocol/server/v/2.5.0) | 2.5.0 | Apache-2.0 |
| [@nodable/entities](https://www.npmjs.com/package/@nodable/entities/v/3.1.0) | 3.1.0 | MIT |
| [@nodelib/fs.scandir](https://www.npmjs.com/package/@nodelib/fs.scandir/v/2.1.5) | 2.1.5 | MIT |
| [@nodelib/fs.stat](https://www.npmjs.com/package/@nodelib/fs.stat/v/2.0.5) | 2.0.5 | MIT |
| [@nodelib/fs.walk](https://www.npmjs.com/package/@nodelib/fs.walk/v/1.2.8) | 1.2.8 | MIT |
| [@opentelemetry/api](https://www.npmjs.com/package/@opentelemetry/api/v/1.9.1) | 1.9.1 | Apache-2.0 |
| [@pinojs/redact](https://www.npmjs.com/package/@pinojs/redact/v/0.4.0) | 0.4.0 | MIT |
| [@popperjs/core](https://www.npmjs.com/package/@popperjs/core/v/2.11.8) | 2.11.8 | MIT |
| [@sindresorhus/fnv1a](https://www.npmjs.com/package/@sindresorhus/fnv1a/v/3.1.0) | 3.1.0 | MIT |
| [@svgdotjs/svg.draggable.js](https://www.npmjs.com/package/@svgdotjs/svg.draggable.js/v/3.0.7) | 3.0.7 | MIT |
| [@svgdotjs/svg.filter.js](https://www.npmjs.com/package/@svgdotjs/svg.filter.js/v/3.0.10) | 3.0.10 | MIT |
| [@svgdotjs/svg.js](https://www.npmjs.com/package/@svgdotjs/svg.js/v/3.2.8) | 3.2.8 | MIT |
| [@svgdotjs/svg.resize.js](https://www.npmjs.com/package/@svgdotjs/svg.resize.js/v/2.0.7) | 2.0.7 | MIT |
| [@svgdotjs/svg.select.js](https://www.npmjs.com/package/@svgdotjs/svg.select.js/v/4.0.5) | 4.0.5 | MIT |
| [@swc/helpers](https://www.npmjs.com/package/@swc/helpers/v/0.5.23) | 0.5.23 | Apache-2.0 |
| [@tanstack/virtual-core](https://www.npmjs.com/package/@tanstack/virtual-core/v/3.19.9) | 3.19.9 | MIT |
| [@tanstack/vue-virtual](https://www.npmjs.com/package/@tanstack/vue-virtual/v/3.13.50) | 3.13.50 | MIT |
| [@types/node](https://www.npmjs.com/package/@types/node/v/10.17.60) | 10.17.60 | MIT |
| [@types/web-bluetooth](https://www.npmjs.com/package/@types/web-bluetooth/v/0.0.20) | 0.0.20 | MIT |
| [@types/web-bluetooth](https://www.npmjs.com/package/@types/web-bluetooth/v/0.0.21) | 0.0.21 | MIT |
| [@vue/compiler-core](https://www.npmjs.com/package/@vue/compiler-core/v/3.5.44) | 3.5.44 | MIT |
| [@vue/compiler-dom](https://www.npmjs.com/package/@vue/compiler-dom/v/3.5.44) | 3.5.44 | MIT |
| [@vue/compiler-sfc](https://www.npmjs.com/package/@vue/compiler-sfc/v/3.5.44) | 3.5.44 | MIT |
| [@vue/compiler-ssr](https://www.npmjs.com/package/@vue/compiler-ssr/v/3.5.44) | 3.5.44 | MIT |
| [@vue/devtools-api](https://www.npmjs.com/package/@vue/devtools-api/v/6.6.4) | 6.6.4 | MIT |
| [@vue/reactivity](https://www.npmjs.com/package/@vue/reactivity/v/3.5.44) | 3.5.44 | MIT |
| [@vue/runtime-core](https://www.npmjs.com/package/@vue/runtime-core/v/3.5.44) | 3.5.44 | MIT |
| [@vue/runtime-dom](https://www.npmjs.com/package/@vue/runtime-dom/v/3.5.44) | 3.5.44 | MIT |
| [@vue/server-renderer](https://www.npmjs.com/package/@vue/server-renderer/v/3.5.44) | 3.5.44 | MIT |
| [@vue/shared](https://www.npmjs.com/package/@vue/shared/v/3.5.44) | 3.5.44 | MIT |
| [@vueuse/core](https://www.npmjs.com/package/@vueuse/core/v/11.3.0) | 11.3.0 | MIT |
| [@vueuse/core](https://www.npmjs.com/package/@vueuse/core/v/14.4.0) | 14.4.0 | MIT |
| [@vueuse/metadata](https://www.npmjs.com/package/@vueuse/metadata/v/11.3.0) | 11.3.0 | MIT |
| [@vueuse/metadata](https://www.npmjs.com/package/@vueuse/metadata/v/14.4.0) | 14.4.0 | MIT |
| [@vueuse/shared](https://www.npmjs.com/package/@vueuse/shared/v/11.3.0) | 11.3.0 | MIT |
| [@vueuse/shared](https://www.npmjs.com/package/@vueuse/shared/v/14.4.0) | 14.4.0 | MIT |
| [@wokwi/bmp-ts](https://www.npmjs.com/package/@wokwi/bmp-ts/v/3.0.0) | 3.0.0 | MIT |
| [@wxt-dev/browser](https://www.npmjs.com/package/@wxt-dev/browser/v/0.3.10) | 0.3.10 | MIT |
| [@yr/monotone-cubic-spline](https://www.npmjs.com/package/@yr/monotone-cubic-spline/v/1.0.3) | 1.0.3 | MIT |
| [abstract-logging](https://www.npmjs.com/package/abstract-logging/v/2.0.1) | 2.0.1 | MIT |
| [ajv](https://www.npmjs.com/package/ajv/v/8.20.0) | 8.20.0 | MIT |
| [ajv-formats](https://www.npmjs.com/package/ajv-formats/v/3.0.1) | 3.0.1 | MIT |
| [animate.css](https://www.npmjs.com/package/animate.css/v/4.1.1) | 4.1.1 | MIT |
| [any-promise](https://www.npmjs.com/package/any-promise/v/1.3.0) | 1.3.0 | MIT |
| [anymatch](https://www.npmjs.com/package/anymatch/v/3.1.3) | 3.1.3 | ISC |
| [anynum](https://www.npmjs.com/package/anynum/v/1.0.1) | 1.0.1 | MIT |
| [apexcharts](https://www.npmjs.com/package/apexcharts/v/4.7.0) | 4.7.0 | MIT |
| [arg](https://www.npmjs.com/package/arg/v/5.0.2) | 5.0.2 | MIT |
| [aria-hidden](https://www.npmjs.com/package/aria-hidden/v/1.2.6) | 1.2.6 | MIT |
| [atomic-sleep](https://www.npmjs.com/package/atomic-sleep/v/1.0.0) | 1.0.0 | MIT |
| [avvio](https://www.npmjs.com/package/avvio/v/9.3.1) | 9.3.1 | MIT |
| [better-sqlite3](https://www.npmjs.com/package/better-sqlite3/v/13.1.1) | 13.1.1 | MIT |
| [binary-extensions](https://www.npmjs.com/package/binary-extensions/v/2.3.0) | 2.3.0 | MIT |
| [braces](https://www.npmjs.com/package/braces/v/3.0.3) | 3.0.3 | MIT |
| [camelcase-css](https://www.npmjs.com/package/camelcase-css/v/2.0.1) | 2.0.1 | MIT |
| [chokidar](https://www.npmjs.com/package/chokidar/v/3.6.0) | 3.6.0 | MIT |
| [class-variance-authority](https://www.npmjs.com/package/class-variance-authority/v/0.7.1) | 0.7.1 | Apache-2.0 |
| [clsx](https://www.npmjs.com/package/clsx/v/2.1.1) | 2.1.1 | MIT |
| [comlink](https://www.npmjs.com/package/comlink/v/4.4.2) | 4.4.2 | Apache-2.0 |
| [commander](https://www.npmjs.com/package/commander/v/4.1.1) | 4.1.1 | MIT |
| [cookie](https://www.npmjs.com/package/cookie/v/2.0.1) | 2.0.1 | MIT |
| [csstype](https://www.npmjs.com/package/csstype/v/3.2.3) | 3.2.3 | MIT |
| [defu](https://www.npmjs.com/package/defu/v/6.1.7) | 6.1.7 | MIT |
| [dequal](https://www.npmjs.com/package/dequal/v/2.0.3) | 2.0.3 | MIT |
| [detect-libc](https://www.npmjs.com/package/detect-libc/v/2.1.2) | 2.1.2 | Apache-2.0 |
| [didyoumean](https://www.npmjs.com/package/didyoumean/v/1.2.2) | 1.2.2 | Apache-2.0 |
| [dlv](https://www.npmjs.com/package/dlv/v/1.1.3) | 1.1.3 | MIT |
| [dot-prop](https://www.npmjs.com/package/dot-prop/v/9.0.0) | 9.0.0 | MIT |
| [duplexify](https://www.npmjs.com/package/duplexify/v/4.1.3) | 4.1.3 | MIT |
| [electron-overlay-window](https://www.npmjs.com/package/electron-overlay-window/v/4.1.0) | 4.1.0 | MIT |
| [end-of-stream](https://www.npmjs.com/package/end-of-stream/v/1.4.5) | 1.4.5 | MIT |
| [entities](https://www.npmjs.com/package/entities/v/7.0.1) | 7.0.1 | BSD-2-Clause |
| [es-errors](https://www.npmjs.com/package/es-errors/v/1.3.0) | 1.3.0 | MIT |
| [estree-walker](https://www.npmjs.com/package/estree-walker/v/2.0.2) | 2.0.2 | MIT |
| [fast-decode-uri-component](https://www.npmjs.com/package/fast-decode-uri-component/v/1.0.1) | 1.0.1 | MIT |
| [fast-deep-equal](https://www.npmjs.com/package/fast-deep-equal/v/3.1.3) | 3.1.3 | MIT |
| [fast-glob](https://www.npmjs.com/package/fast-glob/v/3.3.3) | 3.3.3 | MIT |
| [fast-json-stringify](https://www.npmjs.com/package/fast-json-stringify/v/7.1.4) | 7.1.4 | MIT |
| [fast-querystring](https://www.npmjs.com/package/fast-querystring/v/1.1.2) | 1.1.2 | MIT |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/3.1.9) | 3.1.9 | BSD-3-Clause |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/4.2.3) | 4.2.3 | BSD-3-Clause |
| [fast-xml-builder](https://www.npmjs.com/package/fast-xml-builder/v/1.3.2) | 1.3.2 | MIT |
| [fast-xml-parser](https://www.npmjs.com/package/fast-xml-parser/v/5.12.1) | 5.12.1 | MIT |
| [fastest-levenshtein](https://www.npmjs.com/package/fastest-levenshtein/v/1.0.16) | 1.0.16 | MIT |
| [fastify](https://www.npmjs.com/package/fastify/v/5.12.7) | 5.12.7 | MIT |
| [fastify-plugin](https://www.npmjs.com/package/fastify-plugin/v/6.0.1) | 6.0.1 | MIT |
| [fastq](https://www.npmjs.com/package/fastq/v/1.20.3) | 1.20.3 | ISC |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | 6.5.0 | MIT |
| [fill-range](https://www.npmjs.com/package/fill-range/v/7.1.1) | 7.1.1 | MIT |
| [find-my-way](https://www.npmjs.com/package/find-my-way/v/9.10.0) | 9.10.0 | MIT |
| [function-bind](https://www.npmjs.com/package/function-bind/v/1.1.2) | 1.1.2 | MIT |
| [glob-parent](https://www.npmjs.com/package/glob-parent/v/5.1.2) | 5.1.2 | ISC |
| [glob-parent](https://www.npmjs.com/package/glob-parent/v/6.0.2) | 6.0.2 | ISC |
| [hasown](https://www.npmjs.com/package/hasown/v/2.0.4) | 2.0.4 | MIT |
| [hono](https://www.npmjs.com/package/hono/v/4.13.26) | 4.13.26 | MIT |
| [inherits](https://www.npmjs.com/package/inherits/v/2.0.4) | 2.0.4 | ISC |
| [ini](https://www.npmjs.com/package/ini/v/6.0.0) | 6.0.0 | ISC |
| [ipaddr.js](https://www.npmjs.com/package/ipaddr.js/v/2.5.0) | 2.5.0 | MIT |
| [is-binary-path](https://www.npmjs.com/package/is-binary-path/v/2.1.0) | 2.1.0 | MIT |
| [is-core-module](https://www.npmjs.com/package/is-core-module/v/2.17.0) | 2.17.0 | MIT |
| [is-extglob](https://www.npmjs.com/package/is-extglob/v/2.1.1) | 2.1.1 | MIT |
| [is-glob](https://www.npmjs.com/package/is-glob/v/4.0.3) | 4.0.3 | MIT |
| [is-number](https://www.npmjs.com/package/is-number/v/7.0.0) | 7.0.0 | MIT |
| [is-unsafe](https://www.npmjs.com/package/is-unsafe/v/2.0.3) | 2.0.3 | MIT |
| [jiti](https://www.npmjs.com/package/jiti/v/1.21.7) | 1.21.7 | MIT |
| [json-schema-ref-resolver](https://www.npmjs.com/package/json-schema-ref-resolver/v/3.0.1) | 3.0.1 | MIT |
| [json-schema-traverse](https://www.npmjs.com/package/json-schema-traverse/v/1.0.0) | 1.0.0 | MIT |
| [koffi](https://www.npmjs.com/package/koffi/v/3.3.4) | 3.3.4 | MIT |
| [kysely](https://www.npmjs.com/package/kysely/v/0.29.7) | 0.29.7 | MIT |
| [light-my-request](https://www.npmjs.com/package/light-my-request/v/6.8.0) | 6.8.0 | BSD-3-Clause |
| [lilconfig](https://www.npmjs.com/package/lilconfig/v/3.1.4) | 3.1.4 | MIT |
| [lines-and-columns](https://www.npmjs.com/package/lines-and-columns/v/1.2.4) | 1.2.4 | MIT |
| [luxon](https://www.npmjs.com/package/luxon/v/3.7.2) | 3.7.2 | MIT |
| [magic-string](https://www.npmjs.com/package/magic-string/v/0.30.21) | 0.30.21 | MIT |
| [merge2](https://www.npmjs.com/package/merge2/v/1.4.1) | 1.4.1 | MIT |
| [micromatch](https://www.npmjs.com/package/micromatch/v/4.0.8) | 4.0.8 | MIT |
| [mz](https://www.npmjs.com/package/mz/v/2.7.0) | 2.7.0 | MIT |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.20) | 3.3.20 | MIT |
| [neverthrow](https://www.npmjs.com/package/neverthrow/v/8.2.0) | 8.2.0 | MIT |
| [node-addon-api](https://www.npmjs.com/package/node-addon-api/v/8.9.2) | 8.9.2 | MIT |
| [node-gyp-build](https://www.npmjs.com/package/node-gyp-build/v/4.8.4) | 4.8.4 | MIT |
| [normalize-path](https://www.npmjs.com/package/normalize-path/v/3.0.0) | 3.0.0 | MIT |
| [object-assign](https://www.npmjs.com/package/object-assign/v/4.1.1) | 4.1.1 | MIT |
| [object-hash](https://www.npmjs.com/package/object-hash/v/3.0.0) | 3.0.0 | MIT |
| [ohash](https://www.npmjs.com/package/ohash/v/2.0.12) | 2.0.12 | MIT |
| [on-exit-leak-free](https://www.npmjs.com/package/on-exit-leak-free/v/2.1.2) | 2.1.2 | MIT |
| [once](https://www.npmjs.com/package/once/v/1.4.0) | 1.4.0 | ISC |
| [path-expression-matcher](https://www.npmjs.com/package/path-expression-matcher/v/1.6.2) | 1.6.2 | MIT |
| [path-parse](https://www.npmjs.com/package/path-parse/v/1.0.7) | 1.0.7 | MIT |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | 1.1.1 | ISC |
| [picomatch](https://www.npmjs.com/package/picomatch/v/2.3.2) | 2.3.2 | MIT |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | 4.0.7 | MIT |
| [pino](https://www.npmjs.com/package/pino/v/10.4.0) | 10.4.0 | MIT |
| [pino-abstract-transport](https://www.npmjs.com/package/pino-abstract-transport/v/3.0.0) | 3.0.0 | MIT |
| [pino-std-serializers](https://www.npmjs.com/package/pino-std-serializers/v/7.1.0) | 7.1.0 | MIT |
| [pirates](https://www.npmjs.com/package/pirates/v/4.0.7) | 4.0.7 | MIT |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.35) | 8.5.35 | MIT |
| [postcss-import](https://www.npmjs.com/package/postcss-import/v/15.1.0) | 15.1.0 | MIT |
| [postcss-js](https://www.npmjs.com/package/postcss-js/v/4.1.0) | 4.1.0 | MIT |
| [postcss-load-config](https://www.npmjs.com/package/postcss-load-config/v/6.0.1) | 6.0.1 | MIT |
| [postcss-nested](https://www.npmjs.com/package/postcss-nested/v/6.2.0) | 6.2.0 | MIT |
| [postcss-selector-parser](https://www.npmjs.com/package/postcss-selector-parser/v/6.1.6) | 6.1.6 | MIT |
| [postcss-value-parser](https://www.npmjs.com/package/postcss-value-parser/v/4.2.0) | 4.2.0 | MIT |
| [process-warning](https://www.npmjs.com/package/process-warning/v/5.1.1) | 5.1.1 | MIT |
| [queue-microtask](https://www.npmjs.com/package/queue-microtask/v/1.2.3) | 1.2.3 | MIT |
| [quick-format-unescaped](https://www.npmjs.com/package/quick-format-unescaped/v/4.0.4) | 4.0.4 | MIT |
| [read-cache](https://www.npmjs.com/package/read-cache/v/1.0.2) | 1.0.2 | MIT |
| [readable-stream](https://www.npmjs.com/package/readable-stream/v/3.6.2) | 3.6.2 | MIT |
| [readdirp](https://www.npmjs.com/package/readdirp/v/3.6.0) | 3.6.0 | MIT |
| [real-require](https://www.npmjs.com/package/real-require/v/1.0.0) | 1.0.0 | MIT |
| [reka-ui](https://www.npmjs.com/package/reka-ui/v/2.11.0) | 2.11.0 | MIT |
| [require-from-string](https://www.npmjs.com/package/require-from-string/v/2.0.2) | 2.0.2 | MIT |
| [resolve](https://www.npmjs.com/package/resolve/v/1.22.13) | 1.22.13 | MIT |
| [ret](https://www.npmjs.com/package/ret/v/0.5.1) | 0.5.1 | MIT |
| [reusify](https://www.npmjs.com/package/reusify/v/1.1.0) | 1.1.0 | MIT |
| [rfdc](https://www.npmjs.com/package/rfdc/v/1.4.1) | 1.4.1 | MIT |
| [run-parallel](https://www.npmjs.com/package/run-parallel/v/1.2.0) | 1.2.0 | MIT |
| [safe-buffer](https://www.npmjs.com/package/safe-buffer/v/5.2.1) | 5.2.1 | MIT |
| [safe-regex2](https://www.npmjs.com/package/safe-regex2/v/5.1.2) | 5.1.2 | MIT |
| [safe-stable-stringify](https://www.npmjs.com/package/safe-stable-stringify/v/2.5.0) | 2.5.0 | MIT |
| [secure-json-parse](https://www.npmjs.com/package/secure-json-parse/v/4.1.1) | 4.1.1 | BSD-3-Clause |
| [semver](https://www.npmjs.com/package/semver/v/7.8.6) | 7.8.6 | ISC |
| [set-cookie-parser](https://www.npmjs.com/package/set-cookie-parser/v/3.2.1) | 3.2.1 | MIT |
| [sockette](https://www.npmjs.com/package/sockette/v/2.0.6) | 2.0.6 | MIT |
| [sonic-boom](https://www.npmjs.com/package/sonic-boom/v/4.2.1) | 4.2.1 | MIT |
| [sortablejs](https://www.npmjs.com/package/sortablejs/v/1.14.0) | 1.14.0 | MIT |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.3.0) | 1.3.0 | BSD-3-Clause |
| [split2](https://www.npmjs.com/package/split2/v/4.2.0) | 4.2.0 | ISC |
| [stream-shift](https://www.npmjs.com/package/stream-shift/v/1.0.3) | 1.0.3 | MIT |
| [string_decoder](https://www.npmjs.com/package/string_decoder/v/1.3.0) | 1.3.0 | MIT |
| [strnum](https://www.npmjs.com/package/strnum/v/2.5.1) | 2.5.1 | MIT |
| [sucrase](https://www.npmjs.com/package/sucrase/v/3.35.1) | 3.35.1 | MIT |
| [supports-preserve-symlinks-flag](https://www.npmjs.com/package/supports-preserve-symlinks-flag/v/1.0.0) | 1.0.0 | MIT |
| [tailwind-merge](https://www.npmjs.com/package/tailwind-merge/v/3.7.0) | 3.7.0 | MIT |
| [tailwindcss](https://www.npmjs.com/package/tailwindcss/v/3.4.19) | 3.4.19 | MIT |
| [tailwindcss](https://www.npmjs.com/package/tailwindcss/v/4.3.3) | 4.3.3 | MIT |
| [thenify](https://www.npmjs.com/package/thenify/v/3.3.1) | 3.3.1 | MIT |
| [thenify-all](https://www.npmjs.com/package/thenify-all/v/1.6.0) | 1.6.0 | MIT |
| [thread-stream](https://www.npmjs.com/package/thread-stream/v/4.2.0) | 4.2.0 | MIT |
| [throttle-debounce](https://www.npmjs.com/package/throttle-debounce/v/5.0.2) | 5.0.2 | MIT |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | 0.2.17 | MIT |
| [tippy.js](https://www.npmjs.com/package/tippy.js/v/6.3.7) | 6.3.7 | MIT |
| [to-regex-range](https://www.npmjs.com/package/to-regex-range/v/5.0.1) | 5.0.1 | MIT |
| [toad-cache](https://www.npmjs.com/package/toad-cache/v/3.7.4) | 3.7.4 | MIT |
| [ts-interface-checker](https://www.npmjs.com/package/ts-interface-checker/v/0.1.13) | 0.1.13 | Apache-2.0 |
| [tslib](https://www.npmjs.com/package/tslib/v/2.8.1) | 2.8.1 | 0BSD |
| [type-fest](https://www.npmjs.com/package/type-fest/v/4.41.0) | 4.41.0 | (MIT OR CC0-1.0) |
| [uiohook-napi](https://www.npmjs.com/package/uiohook-napi/v/1.5.5) | 1.5.5 | MIT |
| [undici](https://www.npmjs.com/package/undici/v/7.30.1) | 7.30.1 | MIT |
| [util-deprecate](https://www.npmjs.com/package/util-deprecate/v/1.0.2) | 1.0.2 | MIT |
| [vue](https://www.npmjs.com/package/vue/v/3.5.44) | 3.5.44 | MIT |
| [vue-demi](https://www.npmjs.com/package/vue-demi/v/0.14.10) | 0.14.10 | MIT |
| [vue-i18n](https://www.npmjs.com/package/vue-i18n/v/11.4.25) | 11.4.25 | MIT |
| [vue3-apexcharts](https://www.npmjs.com/package/vue3-apexcharts/v/1.1.1) | 1.1.1 | MIT |
| [vuedraggable](https://www.npmjs.com/package/vuedraggable/v/4.1.0) | 4.1.0 | MIT |
| [wrappy](https://www.npmjs.com/package/wrappy/v/1.0.2) | 1.0.2 | ISC |
| [ws](https://www.npmjs.com/package/ws/v/8.23.1) | 8.23.1 | MIT |
| [wxt](https://www.npmjs.com/package/wxt/v/0.21.5) | 0.21.5 | MIT |
| [xml-naming](https://www.npmjs.com/package/xml-naming/v/0.3.1) | 0.3.1 | MIT |
| [zod](https://www.npmjs.com/package/zod/v/4.6.7) | 4.6.7 | MIT |

## Rust crates

| Name | Version | Licence |
| --- | --- | --- |
| [base64](https://crates.io/crates/base64/0.23.1) | 0.23.1 | MIT OR Apache-2.0 |
| [bitflags](https://crates.io/crates/bitflags/2.13.2) | 2.13.2 | MIT OR Apache-2.0 |
| [block-buffer](https://crates.io/crates/block-buffer/0.12.1) | 0.12.1 | MIT OR Apache-2.0 |
| [bytes](https://crates.io/crates/bytes/1.12.2) | 1.12.2 | MIT |
| [cc](https://crates.io/crates/cc/1.10.0) | 1.10.0 | MIT OR Apache-2.0 |
| [cfg-if](https://crates.io/crates/cfg-if/1.0.5) | 1.0.5 | MIT OR Apache-2.0 |
| [const-oid](https://crates.io/crates/const-oid/0.10.2) | 0.10.2 | Apache-2.0 OR MIT |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.3.1) | 0.3.1 | MIT OR Apache-2.0 |
| [crypto-common](https://crates.io/crates/crypto-common/0.2.2) | 0.2.2 | MIT OR Apache-2.0 |
| [digest](https://crates.io/crates/digest/0.11.3) | 0.11.3 | MIT OR Apache-2.0 |
| [fallible-iterator](https://crates.io/crates/fallible-iterator/0.3.0) | 0.3.0 | MIT/Apache-2.0 |
| [fallible-streaming-iterator](https://crates.io/crates/fallible-streaming-iterator/0.1.9) | 0.1.9 | MIT/Apache-2.0 |
| [fastrand](https://crates.io/crates/fastrand/2.5.0) | 2.5.0 | Apache-2.0 OR MIT |
| [find-msvc-tools](https://crates.io/crates/find-msvc-tools/0.1.15) | 0.1.15 | MIT OR Apache-2.0 |
| [foldhash](https://crates.io/crates/foldhash/0.2.0) | 0.2.0 | Zlib |
| [getrandom](https://crates.io/crates/getrandom/0.4.3) | 0.4.3 | MIT OR Apache-2.0 |
| [hashbrown](https://crates.io/crates/hashbrown/0.17.1) | 0.17.1 | MIT OR Apache-2.0 |
| [hashlink](https://crates.io/crates/hashlink/0.12.2) | 0.12.2 | MIT OR Apache-2.0 |
| [http](https://crates.io/crates/http/1.6.0) | 1.6.0 | MIT OR Apache-2.0 |
| [httparse](https://crates.io/crates/httparse/1.10.1) | 1.10.1 | MIT OR Apache-2.0 |
| [hybrid-array](https://crates.io/crates/hybrid-array/0.4.15) | 0.4.15 | MIT OR Apache-2.0 |
| [itoa](https://crates.io/crates/itoa/1.0.18) | 1.0.18 | MIT OR Apache-2.0 |
| [libsqlite3-sys](https://crates.io/crates/libsqlite3-sys/0.40.0) | 0.40.0 | MIT |
| [log](https://crates.io/crates/log/0.4.35) | 0.4.35 | MIT OR Apache-2.0 |
| [memchr](https://crates.io/crates/memchr/2.8.3) | 2.8.3 | Unlicense OR MIT |
| [once_cell](https://crates.io/crates/once_cell/1.21.4) | 1.21.4 | MIT OR Apache-2.0 |
| [percent-encoding](https://crates.io/crates/percent-encoding/2.3.2) | 2.3.2 | MIT OR Apache-2.0 |
| [pkg-config](https://crates.io/crates/pkg-config/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [proc-macro2](https://crates.io/crates/proc-macro2/1.0.107) | 1.0.107 | MIT OR Apache-2.0 |
| [quote](https://crates.io/crates/quote/1.0.47) | 1.0.47 | MIT OR Apache-2.0 |
| [rusqlite](https://crates.io/crates/rusqlite/0.43.0) | 0.43.0 | MIT |
| [serde_core](https://crates.io/crates/serde_core/1.0.230) | 1.0.230 | MIT OR Apache-2.0 |
| [serde_json](https://crates.io/crates/serde_json/1.0.157) | 1.0.157 | MIT OR Apache-2.0 |
| [sha2](https://crates.io/crates/sha2/0.11.1) | 0.11.1 | MIT OR Apache-2.0 |
| [shlex](https://crates.io/crates/shlex/2.0.1) | 2.0.1 | MIT OR Apache-2.0 |
| [smallvec](https://crates.io/crates/smallvec/1.16.4) | 1.16.4 | MIT OR Apache-2.0 |
| [syn](https://crates.io/crates/syn/2.0.119) | 2.0.119 | MIT OR Apache-2.0 |
| [tempfile](https://crates.io/crates/tempfile/3.27.0) | 3.27.0 | MIT OR Apache-2.0 |
| [typenum](https://crates.io/crates/typenum/1.20.1) | 1.20.1 | MIT OR Apache-2.0 |
| [unicode-ident](https://crates.io/crates/unicode-ident/1.0.27) | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| [ureq](https://crates.io/crates/ureq/3.5.1) | 3.5.1 | MIT OR Apache-2.0 |
| [ureq-proto](https://crates.io/crates/ureq-proto/0.7.2) | 0.7.2 | MIT OR Apache-2.0 |
| [utf8-zero](https://crates.io/crates/utf8-zero/0.8.1) | 0.8.1 | MIT OR Apache-2.0 |
| [vcpkg](https://crates.io/crates/vcpkg/0.2.15) | 0.2.15 | MIT/Apache-2.0 |
| [windows](https://crates.io/crates/windows/0.62.2) | 0.62.2 | MIT OR Apache-2.0 |
| [windows-collections](https://crates.io/crates/windows-collections/0.3.2) | 0.3.2 | MIT OR Apache-2.0 |
| [windows-core](https://crates.io/crates/windows-core/0.62.2) | 0.62.2 | MIT OR Apache-2.0 |
| [windows-future](https://crates.io/crates/windows-future/0.3.2) | 0.3.2 | MIT OR Apache-2.0 |
| [windows-implement](https://crates.io/crates/windows-implement/0.60.2) | 0.60.2 | MIT OR Apache-2.0 |
| [windows-interface](https://crates.io/crates/windows-interface/0.59.3) | 0.59.3 | MIT OR Apache-2.0 |
| [windows-link](https://crates.io/crates/windows-link/0.2.1) | 0.2.1 | MIT OR Apache-2.0 |
| [windows-numerics](https://crates.io/crates/windows-numerics/0.3.1) | 0.3.1 | MIT OR Apache-2.0 |
| [windows-result](https://crates.io/crates/windows-result/0.4.1) | 0.4.1 | MIT OR Apache-2.0 |
| [windows-strings](https://crates.io/crates/windows-strings/0.5.1) | 0.5.1 | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.61.2) | 0.61.2 | MIT OR Apache-2.0 |
| [windows-threading](https://crates.io/crates/windows-threading/0.2.1) | 0.2.1 | MIT OR Apache-2.0 |
| [zmij](https://crates.io/crates/zmij/1.0.23) | 1.0.23 | MIT |

## Notes

- The licence texts are in the `licenses` folder of an installed copy: apt.txt, ee2.txt, pob1.txt, pob2.txt, node.txt, npm-packages.txt, rust-crates.txt and the files named above.
- uiohook-napi says MIT and contains libuiohook, GNU LGPL 3.0 or later. Its source ships in the npm package, and the addon is a file of its own that can be replaced.
- Prices are read live from poe.ninja and the trade site; none of them is part of the product.
- Path of Exile is a trademark of Grinding Gear Games. This program is not affiliated with or endorsed by them.
