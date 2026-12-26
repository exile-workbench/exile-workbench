// @layer unit. S17 R29, AC28: uniqueQuote's query names the unique and its base only, never an identified state.
import { describe, expectTypeOf, it } from 'vitest';
import { uniqueQuote } from './unique-quote.ts';

describe('uniqueQuote', () => {
  it('its query type holds name and base only', () => {
    expectTypeOf<Parameters<typeof uniqueQuote>[1]>().toEqualTypeOf<{
      readonly name: string;
      readonly base: string;
    }>();
  });
});
