// @layer module. GHSA-mp7h-j8pr-w35w, GHSA-83rm-6c8r-g728, GHSA-9qc3-h48f-7h96 (vue-i18n 10 -> 11): every message of every
// locale both vendored renderers ship formats through vue-i18n, configured as their src/web/i18n.ts configures it, to
// the message with its list slots ({0}, {1}, ...) replaced by the passed values, so a vue-i18n bump that changes how a
// message formats fails here naming the key.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';
import { z } from 'zod';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const RENDERERS = ['apt', 'ee2'] as const;
// More values than the widest message has slots: every slot gets a distinct value.
const VALUES = ['X0', 'Y1', 'Z2', 'W3', 'V4', 'U5', 'T6', 'S7', 'R8', 'Q9'] as const;
const SLOTS = /\{(\d+)\}/gu;
const HAS_SLOT = /\{\d+\}/u;
// A message file: nested objects whose leaves are message strings.
type Messages = { [key: string]: string | Messages };
const MessageTree: z.ZodType<Messages> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), MessageTree])),
);
// The options both renderers pass createI18n (vendor/*/renderer/src/web/i18n.ts), legacy off as there.
const RENDERER_OPTIONS = {
  legacy: false,
  fallbackLocale: 'en',
  fallbackFormat: true,
  fallbackWarn: false,
  missingWarn: false,
} as const;

/** Every string leaf of a message tree with its dotted key, as t() looks it up. */
const leaves = (tree: unknown, prefix = ''): (readonly [string, string])[] =>
  typeof tree === 'object' && tree !== null
    ? Object.entries(tree).flatMap(([k, v]) =>
        typeof v === 'string' ? [[`${prefix}${k}`, v] as const] : leaves(v, `${prefix}${k}.`),
      )
    : [];

/** The message with each list slot replaced by its value: what t(key, VALUES) must answer. */
const substituted = (message: string): string =>
  message.replace(SLOTS, (slot, index: string) => VALUES[Number(index)] ?? slot);

/**
 * The keys whose t(key, VALUES), through an i18n built from `compiled` the way both renderers build theirs, differs from
 * the plain substitution of `expected`'s message under the same key.
 */
const formatMismatches = (expected: Messages, compiled: Messages, locale: string): string[] => {
  const i18n = createI18n({ ...RENDERER_OPTIONS, locale, messages: { [locale]: compiled } });
  return leaves(expected).flatMap(([key, message]) => {
    const got = i18n.global.t(key, [...VALUES]);
    const want = substituted(message);
    return got === want ? [] : [`${key}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`];
  });
};

/** Every app_i18n.json of a renderer at the pin, by locale folder name. */
const localeFiles = (renderer: string): { locale: string; messages: Messages }[] => {
  const data = join(REPO, 'vendor', renderer, 'renderer', 'public', 'data');
  return readdirSync(data, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const file = join(data, entry.name, 'app_i18n.json');
      const parsed = parseJsonText(readFileSync(file, 'utf8'));
      if (!parsed.ok) {
        throw new Error(`${file} is not JSON`);
      }
      return [{ locale: entry.name, messages: MessageTree.parse(parsed.value) }];
    });
};

describe('renderer messages through vue-i18n', () => {
  it('every message of every locale of both renderers formats to its plain slot substitution, and a planted changed message is named', () => {
    const files = RENDERERS.flatMap((renderer) =>
      localeFiles(renderer).map((file) => ({ renderer, ...file })),
    );
    // A walk that found nothing would pass vacuously: both renderers' English and Russian files, thousands of messages.
    expect(files.map((f) => `${f.renderer}/${f.locale}`)).toEqual(
      expect.arrayContaining(['apt/en', 'apt/ru', 'ee2/en', 'ee2/ru']),
    );
    const all = files.flatMap((f) => leaves(f.messages));
    expect(all.length).toBeGreaterThan(4000);
    expect(all.filter(([, m]) => HAS_SLOT.test(m)).length).toBeGreaterThan(700);

    const mismatches = files.flatMap((f) =>
      formatMismatches(f.messages, f.messages, f.locale).map(
        (m) => `${f.renderer}/${f.locale} ${m}`,
      ),
    );
    expect(mismatches).toEqual([]);

    // A message whose formatting changed (here its compiled text swaps two slots) is named with both strings.
    const planted = formatMismatches(
      { a: { slot: 'value {0} of {1}', plain: 'plain' } },
      { a: { slot: 'value {1} of {0}', plain: 'plain' } },
      'en',
    );
    expect(planted).toEqual(['a.slot: "value Y1 of X0" != "value X0 of Y1"']);
  });
});
