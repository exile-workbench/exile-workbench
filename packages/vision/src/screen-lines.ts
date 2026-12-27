// The read lines as the finders take them: one text and one box per line, the two cards the engine joins into one line taken apart: screenLines, a line's centre and right edge, and a measured length at the window's height: pxOf.
import type { VisionBox, VisionOcrLine, VisionWord } from '@exile-workbench/contracts/vision';

/** One line of text where it stands, in client pixels. */
export type ScreenLine = VisionBox & { readonly text: string };

const MEASURED_HEIGHT = 1440;
/** The lengths measured in a window of 1440 lines, in one of `height`: the game scales its panels with it. */
export const pxOf =
  (height: number) =>
  (measured: number): number =>
    (measured * height) / MEASURED_HEIGHT;

/** Words farther apart than this many line heights belong to two cards. */
const SPLIT_HEIGHTS = 1.6;

export const centreX = (line: VisionBox): number => line.x + line.w / 2;
export const centreY = (line: VisionBox): number => line.y + line.h / 2;
export const rightOf = (line: VisionBox): number => line.x + line.w;

const isApart = (left: VisionWord, right: VisionWord): boolean =>
  right.x - rightOf(left) > SPLIT_HEIGHTS * Math.max(left.h, right.h);

const lineOf = (words: readonly VisionWord[]): ScreenLine => {
  const x = Math.min(...words.map((word) => word.x));
  const y = Math.min(...words.map((word) => word.y));
  return {
    x,
    y,
    w: Math.max(...words.map(rightOf)) - x,
    h: Math.max(...words.map((word) => word.y + word.h)) - y,
    text: words.map((word) => word.text).join(' '),
  };
};

const split = ({ words }: VisionOcrLine): readonly ScreenLine[] => {
  const groups: VisionWord[][] = [];
  let last: VisionWord | null = null;
  for (const word of words) {
    const group = groups.at(-1);
    if (group === undefined || last === null || isApart(last, word)) {
      groups.push([word]);
    } else {
      group.push(word);
    }
    last = word;
  }
  return groups.map(lineOf);
};

/** The program's lines, each cut where two cards stand side by side. */
export const screenLines = (lines: readonly VisionOcrLine[]): readonly ScreenLine[] =>
  lines.flatMap(split);
