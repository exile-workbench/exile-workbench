// Fixture: a module folder with no README.md.
const defineModule = (definition: { readonly name: string }): string => definition.name;
export const noReadmeModule = defineModule({ name: 'no-readme' });
