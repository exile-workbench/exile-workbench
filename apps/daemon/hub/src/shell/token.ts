// readToken (S14 HS5, HS7, R19): the token from the document's ew-token meta, read once, the element removed, held in memory only.
const META = 'meta[name="ew-token"]';

// The one copy of the token: set only by readToken, never written to storage, a cookie or the URL.
const held = Object.seal<{ token: string | null }>({ token: null });

/** The token: the first call reads and removes the meta, later calls answer the held copy. */
export const readToken = (doc: Document): string | null => {
  const meta = doc.querySelector(META);
  if (meta !== null) {
    const content = meta.getAttribute('content') ?? '';
    meta.remove();
    held.token = content === '' ? null : content;
  }
  return held.token;
};
