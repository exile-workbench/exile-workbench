// The four system lines of the game's client log that name a character (S48 R37, D-S48-20): a level gained, a death, a suicide and the answer of `/whois`, as facts that hold no text of the line but the name, class and league.

type LogWords =
  | {
      readonly kind: 'level';
      readonly name: string;
      readonly class: string;
      readonly level: number;
      /** Only the answer of `/whois` names it. */
      readonly league?: string;
    }
  | { readonly kind: 'death'; readonly name: string };

export type LogFact = LogWords & { readonly atMs: number };

// A system line has no sender before its colon, a chat line always has one: `] : ` is what a player cannot write.
const SYSTEM = '] : ';
const STAMP = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d) \d+ [0-9a-f]+ \[INFO Client \d+$/u;

const LEVEL = /^([^\s()]{1,64}) \(([^()]{1,40})\) is now level (\d{1,3})$/u;
const DEATH = /^([^\s()]{1,64}) has (?:been slain|committed suicide)\.$/u;
const WHOIS =
  /^([^\s()]{1,64}) is a level (\d{1,3}) (.{1,40}?) in the (.{1,100}?) league and is currently /u;

const MAX_LEVEL = 100;
/** What the decoder writes for bytes that are no UTF-8: such a name is nobody's. */
const BROKEN = '\u{FFFD}';

const wordsOf = (text: string): LogWords | null => {
  const [, levelled, ofClass, newLevel] = LEVEL.exec(text) ?? [];
  if (levelled !== undefined && ofClass !== undefined) {
    return { kind: 'level', name: levelled, class: ofClass, level: Number(newLevel) };
  }
  const [, asked, level, asClass, league] = WHOIS.exec(text) ?? [];
  if (asked !== undefined && asClass !== undefined && league !== undefined) {
    return { kind: 'level', name: asked, class: asClass, level: Number(level), league };
  }
  const [, died] = DEATH.exec(text) ?? [];
  return died === undefined ? null : { kind: 'death', name: died };
};

const isSound = (words: LogWords): boolean =>
  words.kind === 'death' || (words.level >= 1 && words.level <= MAX_LEVEL);

// The game writes the PC's local time.
const timeOf = (stamp: string): number | null => {
  const [, year, month, day, hour, minute, second] = STAMP.exec(stamp) ?? [];
  if (year === undefined) {
    return null;
  }
  const date = [Number(year), Number(month) - 1, Number(day)] as const;
  return new Date(...date, Number(hour), Number(minute), Number(second)).getTime();
};

const factOf = (line: string): LogFact | null => {
  const at = line.indexOf(SYSTEM);
  const text = line.slice(at + SYSTEM.length);
  const words = at === -1 || text.includes(BROKEN) ? null : wordsOf(text);
  const atMs = words === null ? null : timeOf(line.slice(0, at));
  return words === null || atMs === null || !isSound(words) ? null : { ...words, atMs };
};

/** The facts of whole lines, in their order. */
export const factsOf = (text: string): readonly LogFact[] =>
  text
    .split('\n')
    .map((line) => factOf(line.endsWith('\r') ? line.slice(0, -1) : line))
    .filter((fact) => fact !== null);
