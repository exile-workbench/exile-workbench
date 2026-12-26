// The panel's sheet enters the page once (S20 R5): the head's last child, so it follows EE2's own sheets. The element is
// found by its attribute, no module state, so a second document (a test, a reload) gets its own.
import sheet from './panel.css?raw';

export const ensurePanelStyle = (doc: Document): void => {
  if (doc.head.querySelector('style[data-ew-panel]') !== null) {
    return;
  }
  const style = doc.createElement('style');
  style.setAttribute('data-ew-panel', '');
  style.textContent = sheet;
  doc.head.append(style);
};
