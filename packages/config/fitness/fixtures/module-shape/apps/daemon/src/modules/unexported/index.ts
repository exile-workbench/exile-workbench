// Fixture: a module index whose one defineModule value is not exported.
const defineModule = (definition: { readonly name: string }): string => definition.name;
const hiddenModule = defineModule({ name: 'unexported' });
export const unexportedName = hiddenModule;
