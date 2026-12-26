// @layer unit. S15a R5 (amended 20.12.2026): no screen file, nor the shared My market words (S15b R27), paints a middle dot, a text arrow or a glyph for an icon, writes a game's name another way, or gives a Badge the accent fill of a button.
import { describe, expect, it } from 'vitest';

const FORBIDDEN = [
  { word: '·', fix: 'two elements with a gap' },
  { word: '→', fix: 'two elements, or an SVG icon on a control' },
  { word: ' -> ', fix: 'words' },
  { word: '▾', fix: 'CaretIcon' },
  { word: '▸', fix: 'CaretIcon' },
  { word: '⧉', fix: 'CopyButton' },
  { word: 'variant="loud"', fix: 'warn, danger or muted' },
  { word: "'loud'", fix: 'warn, danger or muted' },
  { word: 'PoE 1', fix: 'PoE1' },
  { word: 'PoE 2', fix: 'PoE2' },
] as const;

// A comment may say what it likes: the rule is about what the page paints.
const withoutComments = (text: string): string =>
  text.replaceAll(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//gu, '').replaceAll(/(?:^|\s)\/\/.*$/gmu, '');

describe('the screens text rules', () => {
  it('no file under screens/ holds a forbidden mark', () => {
    const sources = import.meta.glob<string>(
      [
        '../**/*.ts',
        '../**/*.vue',
        '../../../../../../packages/contracts/src/market-watch/*.ts',
        '!**/*.test.ts',
        '!**/*.testing.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    );
    const files = Object.entries(sources);
    expect(files.length).toBeGreaterThan(40);
    expect(files.some(([name]) => name.endsWith('/market-watch/my-market-view.ts'))).toBe(true);
    const hits = files.flatMap(([name, source]) => {
      const text = withoutComments(source);
      return FORBIDDEN.filter(({ word }) => text.includes(word)).map(
        ({ word, fix }) => `${name}: ${word} (write ${fix})`,
      );
    });
    expect(hits).toEqual([]);
  });
});
