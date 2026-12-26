// The error family's schema cases: the ApiError fixture and its mutation table.
import { ApiErrorSchema, parseApiError } from '../src/error/api-error.ts';
import type { SchemaCase } from './mutate.ts';

const API_ERROR = 'packages/contracts/fixtures/error/api-error.json';

export const apiErrorCase: SchemaCase = {
  name: 'ApiError',
  schema: ApiErrorSchema,
  parse: parseApiError,
  fixtures: [
    { file: `${API_ERROR}#/badRequest`, label: 'bad request' },
    { file: `${API_ERROR}#/internal`, label: 'internal' },
    { file: `${API_ERROR}#/conflict`, label: 'conflict' },
  ],
  mutations: [
    { fixture: 'internal', label: 'stack member', path: ['stack'], op: 'set', value: 'at x (y:1)' },
    { fixture: 'internal', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'internal', label: 'code other', path: ['code'], op: 'set', value: 'boom' },
    { fixture: 'internal', label: 'message empty', path: ['message'], op: 'set', value: '' },
    { fixture: 'internal', label: 'no message', path: ['message'], op: 'delete' },
    {
      fixture: 'bad request',
      label: 'details stack',
      path: ['details', 'stack'],
      op: 'set',
      value: 'at x (y:1)',
    },
    {
      fixture: 'bad request',
      label: 'details number',
      path: ['details', 'where'],
      op: 'set',
      value: 1,
    },
    {
      fixture: 'conflict',
      label: 'conflict reason number',
      path: ['details', 'reason'],
      op: 'set',
      value: 1,
    },
  ],
} as const;

export const errorCases: readonly SchemaCase[] = [apiErrorCase] as const;
