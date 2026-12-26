// A sheet imported as text: Vite's `?raw`, which build-overlay's panelCssPlugin answers with the compiled sheet.
declare module '*.css?raw' {
  const text: string;
  export = text;
}
