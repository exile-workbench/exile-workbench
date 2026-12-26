// @layer module. S20 R2, AC1: EE2's renderer keeps Tailwind 3.4.19, the panel's Tailwind 4 comes as the alias
// tailwindcss-v4 with @tailwindcss/postcss at the hub catalog's version.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const ROOT = join(import.meta.dirname, '..', '..', '..');

const ManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).exactOptional(),
  devDependencies: z.record(z.string(), z.string()).exactOptional(),
});
type Manifest = z.infer<typeof ManifestSchema>;

const WANT_V3 = '3.4.19';

/** `catalogs.hub.tailwindcss` of pnpm-workspace.yaml: the line under `catalogs:` then `hub:`. */
const hubTailwind = (yaml: string): string | null => {
  let section = '';
  let catalog = '';
  for (const line of yaml.split(/\r?\n/u)) {
    const top = /^(\S[^:]*):/u.exec(line);
    if (top !== null) {
      section = top[1] ?? '';
      catalog = '';
      continue;
    }
    const sub = /^ {2}(\S[^:]*):\s*$/u.exec(line);
    if (sub !== null) {
      catalog = sub[1] ?? '';
      continue;
    }
    const entry = /^ {4}'?tailwindcss'?:\s*(\S+)\s*$/u.exec(line);
    if (section === 'catalogs' && catalog === 'hub' && entry !== null) {
      return entry[1] ?? null;
    }
  }
  return null;
};

/** `catalog.<name>` of pnpm-workspace.yaml, the default catalog's line: S21 moved tailwindcss-v4 there (version-pins). */
const defaultCatalog = (yaml: string, name: string): string | null => {
  let section = '';
  for (const line of yaml.split(/\r?\n/u)) {
    const top = /^(\S[^:]*):/u.exec(line);
    if (top !== null) {
      section = top[1] ?? '';
      continue;
    }
    const entry = /^ {2}'?([^':\s]+)'?:\s*(\S+)\s*$/u.exec(line);
    if (section === 'catalog' && entry?.[1] === name) {
      return entry[2] ?? null;
    }
  }
  return null;
};

/** Each of the three pins that does not hold, named; a `catalog:` spec is read as the default catalog's. */
const depsFindings = (
  manifest: Manifest,
  pin: string,
  catalog: (name: string) => string | null,
): readonly string[] => {
  const listed = { ...manifest.dependencies, ...manifest.devDependencies };
  const all = Object.fromEntries(
    Object.entries(listed).map(([name, spec]) => [
      name,
      spec === 'catalog:' ? catalog(name) : spec,
    ]),
  );
  const want: Readonly<Record<string, string>> = {
    tailwindcss: WANT_V3,
    'tailwindcss-v4': `npm:tailwindcss@${pin}`,
    '@tailwindcss/postcss': pin,
  };
  return Object.entries(want)
    .filter(([name, spec]) => all[name] !== spec)
    .map(([name, spec]) => `${name}: ${String(all[name])}, want ${spec}`);
};

describe('panel deps', () => {
  it('tailwindcss stays 3.4.19, tailwindcss-v4 and @tailwindcss/postcss equal catalogs.hub.tailwindcss, and a planted other version of each is named', () => {
    const yaml = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
    const pin = hubTailwind(yaml);
    const catalog = (name: string): string | null => defaultCatalog(yaml, name);
    expect(pin).toMatch(/^4\.\d+\.\d+$/u);
    const v = pin ?? '';
    const parsed = parseJson(
      readFileSync(join(ROOT, 'apps', 'overlay', 'package.json'), 'utf8'),
      ManifestSchema,
      'apps/overlay/package.json',
    );
    expect(parsed.ok).toBe(true);
    const manifest: Manifest = parsed.ok ? parsed.value : {};
    expect(depsFindings(manifest, v, catalog)).toEqual([]);
    const wanted: Readonly<Record<string, string>> = {
      tailwindcss: WANT_V3,
      'tailwindcss-v4': `npm:tailwindcss@${v}`,
      '@tailwindcss/postcss': v,
    };

    const planted: readonly (readonly [string, string])[] = [
      ['tailwindcss', '4.3.3'],
      ['tailwindcss-v4', 'npm:tailwindcss@4.0.0'],
      ['@tailwindcss/postcss', '4.0.0'],
    ];
    for (const [name, spec] of planted) {
      const bad: Manifest = {
        dependencies: { ...manifest.dependencies },
        devDependencies: { ...manifest.devDependencies },
      };
      const where = name === 'tailwindcss' ? 'dependencies' : 'devDependencies';
      const changed = { ...bad, [where]: { ...bad[where], [name]: spec } };
      expect(depsFindings(changed, v, catalog)).toEqual([
        `${name}: ${spec}, want ${String(wanted[name])}`,
      ]);
    }
  });
});
