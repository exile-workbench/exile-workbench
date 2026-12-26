// @layer module. S35 R3, AC3: GGG's OAuth host is named only in the trade package's http folder, where the one transport builds its request.
import { describe, expect, it } from 'vitest';
import { repoRoot } from './cruise.ts';
import { sourceFiles } from './local-modules.ts';

// Split so this file does not name the host it scans for.
const HOST = ['api', 'pathofexile', 'com'].join('.');
const HTTP = 'packages/trade/src/http/';

const namingHost = (
  files: readonly { readonly path: string; readonly text: string }[],
): readonly string[] => files.filter((f) => f.text.includes(HOST)).map((f) => f.path);

describe('OAuth host', () => {
  // The name is built from HOST: the test id reads `api.pathofexile.com appears only under ...`.
  it(`${HOST} appears only under packages/trade/src/http`, () => {
    const files = sourceFiles(repoRoot());
    const named = namingHost(files);

    // A walk that found nothing would pass for the wrong reason.
    expect(files.map((f) => f.path)).toContain(`${HTTP}oauth-transport.ts`);
    expect(named.filter((path) => !path.startsWith(HTTP))).toEqual([]);
    expect(
      namingHost([
        { path: 'packages/trade/src/agent/characters/planted.ts', text: `'https://${HOST}/x'` },
      ]),
    ).toEqual(['packages/trade/src/agent/characters/planted.ts']);
  });
});
