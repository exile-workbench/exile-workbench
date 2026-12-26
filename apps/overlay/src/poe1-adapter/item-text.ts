// APT's parsed item as the panel's item (S24 R12, R13): the raw clipboard text APT main handed the renderer, unchanged.
// No unique is resolved here: `unidUnique` comes only from the panel's pick. Exports panelItemOf.
import type { PanelItem } from '@exile-workbench/price-panel/adapter';

/** The member of APT's `ParsedItem` the panel reads (written out: its type lives in the vendor tree). */
export type AptItem = { readonly rawText: string };

/** Every item APT's price window shows gets the panel: the daemon answers a refusal for what it does not price. */
export const panelItemOf = (parsed: AptItem): PanelItem => ({ itemText: parsed.rawText });
