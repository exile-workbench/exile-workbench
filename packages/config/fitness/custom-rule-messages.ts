// TS-TOOL-7: every restricted entry of the ESLint config (no-restricted-syntax, -imports, -properties, -globals; -exports
// takes no message) and every message of our own rules states its fix as "<why>. Fix: <how>.", read from the flat config array itself so
// each file group's override is seen, not only the groups a sample file resolves to.
import { entriesOf, fieldOf, listOf } from './standard-config.ts';

/** One message and where it sits, for the violation line. */
type Message = { readonly where: string; readonly text: string | undefined };

const RESTRICTED = [
  'no-restricted-syntax',
  'no-restricted-imports',
  'no-restricted-properties',
  'no-restricted-globals',
] as const;
// Our own plugins: their rules are ours to word (third-party plugins word their own).
const OWN_PLUGINS = ['local'] as const;
const STATES_FIX = /\. Fix: \S[\s\S]*\.$/u;

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** The label an entry is known by: its selector, name, group or object.property. */
const labelOf = (entry: unknown): string => {
  if (typeof entry === 'string') {
    return entry;
  }
  const object = textOf(fieldOf(entry, 'object'));
  const property = textOf(fieldOf(entry, 'property'));
  const member =
    object === undefined && property === undefined
      ? undefined
      : `${object ?? '*'}.${property ?? '*'}`;
  return (
    textOf(fieldOf(entry, 'selector')) ??
    textOf(fieldOf(entry, 'name')) ??
    textOf(fieldOf(entry, 'regex')) ??
    member ??
    JSON.stringify(fieldOf(entry, 'group') ?? '?')
  );
};

const describeText = (text: string | undefined): string =>
  text === undefined ? 'has no message' : `says "${text}"`;

const entryMessage = (rule: string, entry: unknown): Message => ({
  where: `${rule} ${labelOf(entry)}`,
  text: typeof entry === 'string' ? undefined : textOf(fieldOf(entry, 'message')),
});

/** The entries of one restricted rule's setting: `[severity, ...entries]`, imports' `paths` and `patterns` opened. */
const restrictedEntries = (rule: string, setting: unknown): readonly Message[] => {
  const [severity, ...entries] = listOf(setting);
  if (severity === 'off' || severity === 0 || severity === undefined) {
    return [];
  }
  return entries.flatMap((entry): readonly Message[] => {
    const nested = [...listOf(fieldOf(entry, 'paths')), ...listOf(fieldOf(entry, 'patterns'))];
    const isGroupObject =
      rule === 'no-restricted-imports' &&
      (fieldOf(entry, 'paths') !== undefined || fieldOf(entry, 'patterns') !== undefined);
    return isGroupObject
      ? nested.map((inner) => entryMessage(rule, inner))
      : [entryMessage(rule, entry)];
  });
};

const ownRuleMessages = (plugins: unknown): readonly Message[] =>
  OWN_PLUGINS.flatMap((plugin) =>
    entriesOf(fieldOf(fieldOf(plugins, plugin), 'rules')).flatMap(([name, rule]) =>
      entriesOf(fieldOf(fieldOf(rule, 'meta'), 'messages')).map(([id, text]) => ({
        where: `${plugin}/${name} message ${id}`,
        text: textOf(text),
      })),
    ),
  );

/** Every restricted entry and own-rule message of a flat ESLint config array. */
export const configMessages = (config: unknown): readonly Message[] =>
  listOf(config).flatMap((block) => [
    ...RESTRICTED.flatMap((rule) =>
      restrictedEntries(rule, fieldOf(fieldOf(block, 'rules'), rule)),
    ),
    ...ownRuleMessages(fieldOf(block, 'plugins')),
  ]);

/** TS-TOOL-7: one line per distinct entry whose message is missing or does not end in "Fix: <how>.". */
export const messageViolations = (config: unknown): readonly string[] => [
  ...new Set(
    configMessages(config)
      .filter((message) => message.text === undefined || !STATES_FIX.test(message.text))
      .map(
        (message) =>
          `TS-TOOL-7: ${message.where} ${describeText(message.text)}. Fix: word it "<why>. Fix: <how>."`,
      ),
  ),
];
