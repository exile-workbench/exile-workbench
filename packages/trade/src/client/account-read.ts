// The account page read outside the client (S27 R11b): the request and family of the client's `account` kind (S16 R24) and its classifier, for one identity's own transport.
import type { Family, Result } from '@exile-workbench/contracts';
import type { TransportFailure, TransportRequest, TransportResponse } from '../bank/types.ts';
import { classify } from './classify.ts';
import { myAccountPath } from './paths.ts';
import { familyOf } from './send.ts';

export const accountRead = (): { readonly family: Family; readonly request: TransportRequest } => ({
  family: familyOf('account'),
  request: { method: 'GET', path: myAccountPath(), body: null },
});

/** The page's text, or the cause class of any other answer (a redirect to the login page included). */
export const accountPageOf = (
  response: TransportResponse,
): Result<string, TransportFailure['cause']> => {
  const page = classify('account', response).result;
  if (page.ok) {
    return page;
  }
  return { ok: false, error: page.error.kind === 'transport' ? page.error.cause : 'http' };
};
