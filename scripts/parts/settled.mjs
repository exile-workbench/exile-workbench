// Work side by side in a temp folder: every job runs to its end before the folder may go. Exports settled.

/** The jobs' answers, or the first failure in the order given, thrown when all of them have ended. @template T @param {readonly Promise<T>[]} jobs @returns {Promise<T[]>} */
export const settled = async (jobs) => {
  const ended = await Promise.allSettled(jobs);
  return ended.map((one) => {
    if (one.status === 'rejected') {
      throw one.reason;
    }
    return one.value;
  });
};
