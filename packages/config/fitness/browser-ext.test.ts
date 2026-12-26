// @layer module. S32 R18, R20, AC18 (the source part), AC20: the extension's tests launch only headless Playwright Chromium through launchPersistentContext with channel chromium, nothing runs WXT's dev server, wxt.config.ts keeps webExt disabled, and every fixture of the extension carries a provenance line and no cookie or account name.
import { describe, expect, it } from 'vitest';
import { browserExtFindings, extensionFiles, RULES } from './browser-ext.ts';
import type { Finding } from './local-modules.ts';
import { repoRoot, tree } from './cruise.ts';

// Findings in a stable order: the walk's order is the file system's.
const byPlace = (findings: readonly Finding[]): readonly string[] =>
  findings.map((f) => `${f.at} ${f.rule}`).sort((a, b) => (a < b ? -1 : 1));

const PLANTED = 'apps/browser-ext/test/planted';
const FIXTURES = 'apps/browser-ext/test/fixtures';
const planted = (): readonly Finding[] => browserExtFindings(extensionFiles(tree('browser-ext')));

describe('browser-ext fitness', () => {
  it('the tree passes', () => {
    const files = extensionFiles(repoRoot());
    // A walk that read nothing would pass for the wrong reason.
    const probe = files.find((f) => f.path === 'apps/browser-ext/test/probe/platform.e2e.test.ts');
    expect(probe?.text).toContain('launchPersistentContext(');
    expect(files.map((f) => f.path)).toContain('scripts/gate.mjs');
    expect(files.find((f) => f.path === 'apps/browser-ext/wxt.config.ts')?.text).toContain(
      'webExt',
    );
    expect(files.find((f) => f.path === 'apps/browser-ext/package.json')?.text).toContain(
      'wxt build',
    );
    expect(browserExtFindings(files)).toEqual([]);
  });

  it('planted fixture files under the extension tests or scripts/ holding headless false, a launch without channel chromium, launch( instead of launchPersistentContext(, slowMo, devtools true, a script running wxt dev, and a wxt.config.ts without webExt disabled each fail naming the file and the rule', () => {
    const sources = planted().filter((f) => !f.at.startsWith(FIXTURES));
    expect(byPlace(sources)).toEqual(
      byPlace([
        { rule: RULES.headed, at: `${PLANTED}/headed.ts:3` },
        { rule: RULES.noChannel, at: `${PLANTED}/no-channel.ts:3` },
        { rule: RULES.launch, at: `${PLANTED}/plain-launch.ts:2` },
        { rule: RULES.slowMo, at: `${PLANTED}/slow-mo.ts:3` },
        { rule: RULES.devtools, at: `${PLANTED}/devtools.ts:2` },
        { rule: RULES.wxtDev, at: `${PLANTED}/wxt-dev.mjs:4` },
        { rule: RULES.wxtDev, at: `${PLANTED}/wxt-dev.mjs:5` },
        { rule: RULES.wxtDev, at: 'apps/browser-ext/package.json#dev' },
        { rule: RULES.wxtDev, at: 'apps/browser-ext/package.json#start' },
        { rule: RULES.webExt, at: 'apps/browser-ext/wxt.config.ts' },
        // R20 reads scripts/ as well as the extension's tests.
        { rule: RULES.headed, at: 'scripts/headed-launch.mjs:3' },
      ]),
    );
    // The allowed forms (wxt build, zip and prepare, the bin path, the imports, the R19 launch, a spy) pass.
    expect(planted().filter((f) => f.at.includes('/clean.ts'))).toEqual([]);
  });

  it('a tree without wxt.config.ts fails', () => {
    expect(browserExtFindings([])).toEqual([
      { rule: RULES.webExt, at: 'apps/browser-ext/wxt.config.ts' },
    ]);
  });
});

describe('browser-ext fixtures', () => {
  it('every file under apps/browser-ext/test/fixtures carries a provenance line, and a planted POESESSID, a Set-Cookie value or a name#1234 pattern fails', () => {
    const tree = browserExtFindings(extensionFiles(repoRoot()));
    expect(tree.filter((f) => f.at.startsWith(FIXTURES))).toEqual([]);

    expect(byPlace(planted().filter((f) => f.at.startsWith(FIXTURES)))).toEqual(
      byPlace([
        { rule: RULES.provenance, at: `${FIXTURES}/no-provenance.html` },
        { rule: RULES.session, at: `${FIXTURES}/session.ts:2` },
        { rule: RULES.cookie, at: `${FIXTURES}/cookie.ts:4` },
        { rule: RULES.account, at: `${FIXTURES}/account.html:3` },
      ]),
    );
  });
});
