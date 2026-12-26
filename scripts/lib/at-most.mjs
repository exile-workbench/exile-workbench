// Runs one job an item, only so many side by side. Exports atMost.

/**
 * What `use` answers for each item, in the items' order. The next one starts when one ends; a throw ends the call once the ones under way have ended.
 * @template T, R
 * @param {number} most @param {readonly T[]} items @param {(item: T) => Promise<R>} use @returns {Promise<R[]>}
 */
export const atMost = async (most, items, use) => {
  /** @type {R[]} */ const answers = [];
  // One iterator for all of them: each takes the next item when it is free.
  const waiting = items.entries();
  const ended = await Promise.allSettled(
    Array.from({ length: most }, async () => {
      for (const [at, item] of waiting) {
        answers[at] = await use(item);
      }
    }),
  );
  const broken = ended.find((e) => e.status === 'rejected');
  if (broken !== undefined) {
    throw broken.reason;
  }
  return answers;
};
