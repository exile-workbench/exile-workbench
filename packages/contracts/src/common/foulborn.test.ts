// @layer unit. S23 R14, AC10: a Foulborn name with U+0020 or U+00A0 after the prefix reads undecorated, any other name as it is.
import { describe, expect, it } from 'vitest';
import { undecoratedName } from './foulborn.ts';

describe('undecoratedName', () => {
  it("reads Foulborn Atziri's Promise with U+0020 and U+00A0 as Atziri's Promise and leaves another name as it is", () => {
    expect(
      ["Foulborn Atziri's Promise", "Foulborn\u00A0Atziri's Promise", 'Foulbornite'].map(
        undecoratedName,
      ),
    ).toEqual(["Atziri's Promise", "Atziri's Promise", 'Foulbornite']);
  });
});
