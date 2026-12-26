// Fixture: a module index with two defineModule values; the slash-star in one string and the star-slash in another are no comment.
const defineModule = (definition: { readonly name: string }): string => definition.name;
export const glob = 'modules/*';
export const twoModule = defineModule({ name: 'two' });
export const otherModule = defineModule({ name: '*/other' });
