// The one clock adapter of the Hub pages: the wall clock is read here only, the entries hand it to their components and tests pass a fake.

export const nowMs = (): number => Date.now();
