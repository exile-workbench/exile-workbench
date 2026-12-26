# Vue: the Hub and the overlay mounts

Only what our own Vue code needs. Vendored upstream renderers (ADR-0005) are linted by their own
config and are outside this standard. ESLint uses `eslint-plugin-vue` `flat/recommended-error` (every
preset rule at `error`) plus the rules below. Templates are type-checked by `vue-tsc` on TS 6.

| ID | Rule | Why | Enforcer | Setting |
|---|---|---|---|---|
| TS-VUE-1 | The script block is TypeScript | One language. A plain `<script>` escapes the checker | `eslint:vue/block-lang` | `{ script: { lang: 'ts' } }` |
| TS-VUE-2 | Components use `<script setup>` only | One way to write a component | `eslint:vue/component-api-style` | `['error', ['script-setup']]` |
| TS-VUE-3 | Props are declared by type (`defineProps<Props>()`) | The props type is the contract, checked by vue-tsc | `eslint:vue/define-props-declaration` | `['error', 'type-based']` |
| TS-VUE-4 | Emits are declared by type | Same, for events | `eslint:vue/define-emits-declaration` | `['error', 'type-based']` |
| TS-VUE-5 | `ref()` with no initial value names its type | An untyped `ref()` is `Ref<undefined>` | `eslint:vue/require-typed-ref` | default options |
| TS-VUE-6 | No `v-html` | The Hub shows item and listing text that comes from GGG and other players | `eslint:vue/no-v-html` | preset |
| TS-VUE-7 | Templates are type-checked strictly: unknown components, props and events are errors | A template typo is otherwise a runtime blank | `tsc:strictTemplates` | `vueCompilerOptions.strictTemplates: true` in `packages/config/tsconfig/vue.json`, run by `vue-tsc --noEmit` |

TS-VUE-8 (a screen re-reads on reconnect) is review-only (`review.md`). Vue files are exempt from
TS-SHAPE-1 (a component is its file's default), TS-SHAPE-10 (the file starts with `<script setup>`) and
TS-TYPE-34 (display code may use the user's locale).
