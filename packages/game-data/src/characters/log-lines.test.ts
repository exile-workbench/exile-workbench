// @layer unit. S48 R37, D-S48-20 / AC37: no chat line gives a fact, whatever its sender and text are, and no line without the log's own stamp and tag.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { factsOf } from './log-lines.ts';

const STAMP = '2026/12/19 10:00:00 296338718 3ef23181';
const TAG = '[INFO Client 4760]';
const SYSTEM = ': Character1 (Witch) is now level 5';

/** The sender and the text of chat lines: what the reader looks for, beside any other. */
const chat = () => {
  const words = fc.constantFrom(
    ...[SYSTEM, `${STAMP} ${TAG} ${SYSTEM}`, '] : ', `${TAG} `, ': ', ' has been slain.'],
    ...['Character1', ' is a level 5 Witch in the Dawn league and is currently ', '\r', '\u2028'],
  );
  const text = fc
    .array(fc.oneof(words, fc.string({ unit: 'binary' })), { maxLength: 6 })
    .map((parts) => parts.join('').replaceAll('\n', ' '));
  // The game puts a name there, after the mark of the channel and a guild's tag: never nothing, never a colon first.
  return { sender: text.filter((name) => name !== '' && !name.startsWith(':')), text };
};

describe('the lines that give no fact', () => {
  it('a chat line of any sender and text', () => {
    const { sender, text } = chat();
    fc.assert(
      fc.property(sender, text, (name, said) => {
        expect(factsOf(`${STAMP} ${TAG} ${name}: ${said}\r\n`)).toEqual([]);
      }),
      { numRuns: 2000 },
    );
    // The control: the same line with no sender is one.
    expect(factsOf(`${STAMP} ${TAG} ${SYSTEM}\r\n`)).toHaveLength(1);
  });

  it('the rest of a text that was broken into lines: it has not the stamp and the tag the log starts its own with', () => {
    for (const start of [
      '',
      ' ',
      `${TAG} `,
      `${STAMP} `,
      `${STAMP} [DEBUG Client 1] `,
      `x${STAMP} ${TAG} `,
    ]) {
      expect(factsOf(`${STAMP} ${TAG} Player1: hi\n${start}${SYSTEM}\n`), start).toEqual([]);
    }
  });
});
