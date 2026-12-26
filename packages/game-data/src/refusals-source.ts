// The one parser of the refusal corpus's SOURCE.md rows (S19 R1): SOURCE_ROW and sourceRows.

type RefusalSource = 'old:agent_price_items' | 'price_checks';

export type SourceRow = {
  readonly file: string;
  readonly source: RefusalSource;
  readonly rowId: number;
  readonly tsMs: number;
  /** The old error text, a `\|` of the row read back as `|`. */
  readonly error: string;
  readonly sha256: string;
};

/** One table row: `` | `<file>` | `<source>` | <rowId> | <tsMs> | `<error>` | `<sha256>` | ``. */
export const SOURCE_ROW: RegExp =
  /^\| `([^`]+)` \| `(old:agent_price_items|price_checks)` \| (\d+) \| (\d+) \| `((?:[^`\\]|\\.)*)` \| `([0-9a-f]{64})` \|$/;

const sourceOf = (value: string): RefusalSource | null =>
  value === 'old:agent_price_items' || value === 'price_checks' ? value : null;

/** Every line of `sourceMd` that SOURCE_ROW matches, in file order. */
export const sourceRows = (sourceMd: string): SourceRow[] => {
  const rows: SourceRow[] = [];
  for (const line of sourceMd.split('\n')) {
    const m = SOURCE_ROW.exec(line);
    const source = sourceOf(m?.[2] ?? '');
    if (m === null || source === null) {
      continue;
    }
    rows.push({
      file: m[1] ?? '',
      source,
      rowId: Number(m[3]),
      tsMs: Number(m[4]),
      error: (m[5] ?? '').replaceAll('\\|', '|'),
      sha256: m[6] ?? '',
    });
  }
  return rows;
};
