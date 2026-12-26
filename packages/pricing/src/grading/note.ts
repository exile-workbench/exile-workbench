// The seller note of an item text (S18 R18): the first `Note: ~b/o <amount> <currency>` or `Note: ~price ...` line, as the old audit read it.

export type NoteAsk = { readonly amount: number; readonly currency: string };

const NOTE = /^Note: (~(?:b\/o|price)\s+([\d.]+)\s*([a-z-]+))/i;

/** The ask of the first Note line, null when the first Note line has another form or there is none. */
export const noteAsk = (text: string): NoteAsk | null => {
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith('Note: '));
  const match = line === undefined ? null : NOTE.exec(line.trim());
  if (match === null) {
    return null;
  }
  const amount = Number(match[2]);
  return Number.isFinite(amount) ? { amount, currency: match[3] ?? '' } : null;
};
