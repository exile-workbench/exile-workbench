// @layer unit. S20 R5, AC5: the panel sheet enters the page once, as the head's last child, holding the imported text.
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import sheet from './panel.css?raw';
import { ensurePanelStyle } from './panel-style.ts';

// Vitest hands a CSS import, ?raw included, as empty text (no css option in the config), so this checks the element
// holds the import as it is. The compiled text in the built page is AC11's.

describe('panel style', () => {
  it("two calls on one document leave one style[data-ew-panel], the head's last child at the first call, holding the imported text", () => {
    const doc = document.implementation.createHTMLDocument('panel');
    doc.head.append(doc.createElement('style'), doc.createElement('link'));

    ensurePanelStyle(doc);
    const first = doc.head.lastElementChild;
    expect(first?.matches('style[data-ew-panel]')).toBe(true);

    doc.head.append(doc.createElement('meta'));
    ensurePanelStyle(doc);

    const styles = doc.querySelectorAll('style[data-ew-panel]');
    expect(styles).toHaveLength(1);
    expect(styles[0]).toBe(first);
    expect(styles[0]?.textContent).toBe(sheet);
  });
});
