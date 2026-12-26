// provenance: hand-written stand-ins of pobb.in for the e2e harness (S33 AC5), 10.12.2026: the recorded build page (fixtures/pobbin/page-poe1.html, its item images given the live page's icon size, since the recording's asset URLs were removed) at its recorded path, served by the stub TLS server, and its /raw answer, line 1 of fixtures/pobbin/build1.pob.txt (the copied PoB code of the same build; line 2 is the copy's provenance), answered by a Playwright route because the worker's own fetch does not take the context's certificate exception. Both recordings' provenance: fixtures/pobbin/PROVENANCE.md. The recorded PoE2 page (fixtures/pobbin/poe2/page-poe2.html) and its /raw (line 1 of fixtures/pobbin/poe2/build-poe2.pob.txt) the same way; their provenance: fixtures/pobbin/poe2/PROVENANCE.md. Exports POBBIN_BUILD_PATH, POBBIN_RAW_URL, pobbinRoutes, pobbinRaw, POBBIN_POE2_PATH, POBBIN_POE2_RAW_URL, pobbinPoe2Routes, pobbinPoe2Raw.
import { readFixture } from '@exile-workbench/config/testing';
import type { TlsRoute } from '../../harness/tls-server.ts';

/** The recorded page's path on pobb.in (the build id the page script reads from it). */
export const POBBIN_BUILD_PATH = '/7vZ0sp0OUsV-';

/** The one URL the worker reads the build from. */
export const POBBIN_RAW_URL = `https://pobb.in${POBBIN_BUILD_PATH}/raw`;

/** The build page, a 200; any other path is the server's 404. */
export const pobbinRoutes = (): readonly TlsRoute[] => [
  {
    method: 'GET',
    path: POBBIN_BUILD_PATH,
    answer: {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: `<!doctype html><html><head><meta charset="utf-8"><title>pobb.in</title><style>img.item{width:48px;height:48px}</style></head><body>${readFixture('apps/browser-ext/test/fixtures/pobbin/page-poe1.html')}</body></html>`,
    },
  },
];

/** The PoB code `/raw` answers. */
export const pobbinRaw = (): string =>
  readFixture('apps/browser-ext/test/fixtures/pobbin/build1.pob.txt').split('\n')[0] ?? '';

/** The recorded PoE2 page's path on pobb.in. */
export const POBBIN_POE2_PATH = '/v5UTJqS57JbX';

/** The one URL the worker reads the PoE2 build from. */
export const POBBIN_POE2_RAW_URL = `https://pobb.in${POBBIN_POE2_PATH}/raw`;

/** The PoE2 build page, a 200, its item images and jewel sockets at the live page's icon size. */
export const pobbinPoe2Routes = (): readonly TlsRoute[] => [
  {
    method: 'GET',
    path: POBBIN_POE2_PATH,
    answer: {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: `<!doctype html><html><head><meta charset="utf-8"><title>pobb.in [PoE 2]</title><style>img.item{width:48px;height:48px;display:inline-block}</style></head><body>${readFixture('apps/browser-ext/test/fixtures/pobbin/poe2/page-poe2.html')}</body></html>`,
    },
  },
];

/** The PoE2 PoB code its `/raw` answers. */
export const pobbinPoe2Raw = (): string =>
  readFixture('apps/browser-ext/test/fixtures/pobbin/poe2/build-poe2.pob.txt').split('\n')[0] ?? '';
