// Types a .vue import for tools that read the page's .ts files without vue-tsc (typed ESLint). vue-tsc resolves the real file first.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent;
  export = component;
}
