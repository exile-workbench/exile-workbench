// The 503 of both my-market routes (S28 R12): a poe1 read while the PoE1 store is not open.
import { ApiErrorSchema, type ApiError } from '@exile-workbench/contracts';

export const UNAVAILABLE_STATUS = 503;

export const poe1StoreUnavailable = (): ApiError =>
  ApiErrorSchema.parse({ code: 'internal_error', message: 'PoE1 store unavailable' });
