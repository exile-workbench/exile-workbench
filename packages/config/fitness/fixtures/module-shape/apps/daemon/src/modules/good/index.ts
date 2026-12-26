// Fixture: a module folder of the right shape; defineModule( in this comment is not counted.
const defineModule = (definition: { readonly name: string }): string => definition.name;
const home = 'https://example.invalid';
export const goodModule = defineModule({ name: home });
