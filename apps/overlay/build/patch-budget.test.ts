// @layer module. S6 R2, AC2; S24 R10, AC3: each vendor carries at most 15 patches (the 13 ee2 names R2, R30, S16 R43, EE2 aa52f640 and R14
// list, the 15 apt names of S6, S24, S16 R43, S23 R11 and the tray facts), each at most 200 changed lines (added plus removed) under a header naming its purpose and
// its requirement (S6's or S24's), read from patches/ and checked against planted sets.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Patch = { readonly name: string; readonly text: string };
type Vendor = { readonly vendor: string; readonly patches: readonly Patch[] };

const MAX_PATCHES = 15;
const MAX_CHANGED = 200;
const PATCHES = fileURLToPath(new URL('../../../patches/', import.meta.url));

// The M1 set R2 names, in name order.
const m1 = () => ({
  ee2: [
    '0001-mount-panel.patch',
    '0002-securable.patch',
    '0003-quick-price.patch',
    '0004-currency-titles.patch',
    '0005-trade-data-retry.patch',
    '0006-english-only.patch',
    '0007-first-league.patch',
    // S6 R30, D-172b: the trade listing only on the Search click.
    '0008-search-on-click.patch',
    // S6 R27: the Rate limiting popup reads the daemon bank through main's /ew/status.
    '0009-bank-rate-limits.patch',
    // S16 R43 (amendment of 09.12.2026): the league list read each minute, so EE2's league follows the daemon's.
    '0010-league-follows-daemon.patch',
    // S6 R14 (13.12.2026): the property rows EE2 computes, as a 1.0 item is listed.
    '0012-item-property-rows.patch',
    // S6 R14 (13.12.2026): lines of a 1.0 copy EE2 reads wrong.
    '0013-item-line-reading.patch',
    // S6 R34-R37 (20.12.2026): the price window in a low viewport, one tab per double click, an empty answer, the settings.
    '0014-price-window.patch',
    // S6 R39-R46 (20.12.2026): the price window in use: the filters' keys, the focus, the trade list's errors.
    '0015-price-window-use.patch',
    // S6 R53 (24.12.2026): the ready deadly stash search as his build has it.
    '0016-deadly-search.patch',
  ],
  apt: [
    '0001-mount-ew-main.patch',
    '0002-proxy-to-daemon.patch',
    '0003-poe2-renderer.patch',
    '0004-set-clipboard.patch',
    '0005-events-origin.patch',
    // S16 R11, D-S16-6: the tray's launcher items.
    '0006-tray-launcher.patch',
    // S24 R5-R9 (M3a): the PoE1 panel and quick price, a securable search, the hidden reasons' texts, English first league.
    '0007-mount-panel.patch',
    '0008-quick-price.patch',
    '0009-securable.patch',
    '0010-hidden-reasons.patch',
    '0011-english-first-league.patch',
    // S23 R14: a Foulborn unique's search sets foulborn_item true.
    '0012-foulborn-filter.patch',
    // S16 R43 (amendment of 09.12.2026): the league list read each minute, so APT's league follows the daemon's.
    '0013-league-follows-daemon.patch',
    // S23 R11, S6 R18 (09.12.2026): an implicit line's " (implicit)" mark is cut before its stat is matched, so rung 0
    // counts it.
    '0014-implicit-line.patch',
    // S6 R10: /config hands the renderer the overlay's version and build revision, never Electron's.
    '0015-host-version.patch',
  ],
});

// APT patches keep CRLF bytes (.gitattributes -text): lines are counted, never bytes.
const linesOf = (text: string) => text.split(/\r?\n/);

/** Added plus removed lines inside the hunks: the ---/+++ file lines and the header are not changes. */
const changedLines = (text: string) => {
  let inHunk = false;
  let changed = 0;
  for (const line of linesOf(text)) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
    } else if (line.startsWith('@@')) {
      inHunk = true;
    } else if (inHunk && (line.startsWith('+') || line.startsWith('-'))) {
      changed += 1;
    }
  }
  return changed;
};

/** The header: everything before the first `diff --git`, opening `<vendor>/<stem>: <purpose>` and naming an S6 or S24 requirement. */
const headerFault = (vendor: string, { name, text }: Patch) => {
  const at = text.indexOf('diff --git ');
  const header = at < 0 ? '' : text.slice(0, at);
  const opening = `${vendor}/${name.replace(/\.patch$/, '')}: `;
  const first = linesOf(header)[0] ?? '';
  if (!first.startsWith(opening) || first.slice(opening.length).trim() === '') {
    return `has no header opening "${opening}<purpose>"`;
  }
  return /\bS(?:6|24) R\d+/.test(header) ? null : 'has a header naming no S6 or S24 requirement';
};

/** Every breach of the budget, each naming its vendor or patch file. */
const breaches = (vendors: readonly Vendor[]) =>
  vendors.flatMap(({ vendor, patches }) => [
    ...(patches.length > MAX_PATCHES
      ? [
          `patches/${vendor}: ${String(patches.length)} patches, budget ${String(MAX_PATCHES)}, over it: ${patches
            .slice(MAX_PATCHES)
            .map((p) => p.name)
            .join(', ')}`,
        ]
      : []),
    ...patches.flatMap((patch) => {
      const changed = changedLines(patch.text);
      const fault = headerFault(vendor, patch);
      return [
        ...(changed > MAX_CHANGED
          ? [
              `patches/${vendor}/${patch.name}: ${String(changed)} changed lines, budget ${String(MAX_CHANGED)}`,
            ]
          : []),
        ...(fault === null ? [] : [`patches/${vendor}/${patch.name} ${fault}`]),
      ];
    }),
  ]);

const readVendor = (vendor: string): Vendor => {
  const dir = join(PATCHES, vendor);
  const names = readdirSync(dir)
    .filter((name) => name.endsWith('.patch'))
    .sort((a, b) => (a < b ? -1 : 1));
  return {
    vendor,
    patches: names.map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') })),
  };
};

/** A patch of `changed` lines (half removed, half added) under a valid header. */
const planted = (options: { vendor: string; name: string; changed: number; eol?: string }) => {
  const { vendor, name, changed, eol = '\n' } = options;
  const removed = Math.floor(changed / 2);
  const added = changed - removed;
  return {
    name,
    text: [
      `${vendor}/${name.replace(/\.patch$/, '')}: a planted patch (S6 R2).`,
      '',
      'diff --git a/f.ts b/f.ts',
      '--- a/f.ts',
      '+++ b/f.ts',
      `@@ -1,${String(removed + 1)} +1,${String(added + 1)} @@`,
      ' kept',
      ...Array.from({ length: removed }, (_, i) => `-old ${String(i)}`),
      ...Array.from({ length: added }, (_, i) => `+new ${String(i)}`),
      '',
    ].join(eol),
  };
};

describe('patch budget', () => {
  it('APT holds the fifteen named patches each under 200 changed lines with its header, and a planted sixteenth name or a 201-line patch fails', () => {
    const ee2 = readVendor('ee2');
    const apt = readVendor('apt');

    expect(ee2.patches.map((p) => p.name)).toEqual(m1().ee2);
    expect(apt.patches.map((p) => p.name)).toEqual(m1().apt);
    expect(m1().apt).toHaveLength(15);
    // A sixteenth APT name is not the list R10 names.
    const sixteenthApt = planted({ vendor: 'apt', name: '0016-one-more.patch', changed: 2 });
    expect([...apt.patches, sixteenthApt].map((p) => p.name)).not.toEqual(m1().apt);
    expect(breaches([{ vendor: 'apt', patches: [...apt.patches, sixteenthApt] }])).toEqual([
      'patches/apt: 16 patches, budget 15, over it: 0016-one-more.patch',
    ]);
    // The counter sees every real patch: a parser blind to hunks would pass on zero.
    expect([...ee2.patches, ...apt.patches].every((p) => changedLines(p.text) > 0)).toBe(true);
    expect(breaches([ee2, apt])).toEqual([]);

    const fifteen = Array.from({ length: 15 }, (_, i) =>
      planted({ vendor: 'ee2', name: `${String(i + 1).padStart(4, '0')}-p.patch`, changed: 2 }),
    );
    expect(breaches([{ vendor: 'ee2', patches: fifteen }])).toEqual([]);
    const sixteenth = planted({ vendor: 'ee2', name: '0016-one-more.patch', changed: 2 });
    expect(breaches([{ vendor: 'ee2', patches: [...fifteen, sixteenth] }])).toEqual([
      'patches/ee2: 16 patches, budget 15, over it: 0016-one-more.patch',
    ]);

    // CRLF, as APT patches keep: 200 lines is the budget, 201 is over it. Two real patches make room under the count budget.
    const at = planted({ vendor: 'apt', name: '0005-at.patch', changed: 200, eol: '\r\n' });
    const over = planted({ vendor: 'apt', name: '0006-over.patch', changed: 201, eol: '\r\n' });
    const real = apt.patches.slice(0, MAX_PATCHES - 2);
    expect(breaches([{ vendor: 'apt', patches: [...real, at, over] }])).toEqual([
      'patches/apt/0006-over.patch: 201 changed lines, budget 200',
    ]);

    const bare = planted({ vendor: 'apt', name: '0005-bare.patch', changed: 2 });
    const noHeader = { name: bare.name, text: bare.text.slice(bare.text.indexOf('diff --git ')) };
    const noRequirement = {
      name: '0006-no-req.patch',
      text: planted({ vendor: 'apt', name: '0006-no-req.patch', changed: 2 }).text.replace(
        ' (S6 R2)',
        '',
      ),
    };
    expect(breaches([{ vendor: 'apt', patches: [noHeader, noRequirement] }])).toEqual([
      'patches/apt/0005-bare.patch has no header opening "apt/0005-bare: <purpose>"',
      'patches/apt/0006-no-req.patch has a header naming no S6 or S24 requirement',
    ]);
  });
});
