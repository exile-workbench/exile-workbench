# Brand icon

`icon.svg` is the Exile Workbench icon, the Merchant Wax Seal. `icon-small.svg` is its small-size variant for 16, 24
and 32 px: the same seal, brighter, with a light rim and a light, simplified scales glyph, so the tray icon reads on a
dark taskbar. Everything else is generated from the two:

- `apps/overlay/build/brand-icons.mjs` renders `.build/brand/icon-<size>.png` (16, 24, 32 from `icon-small.svg`; 48,
  64, 128, 256 from `icon.svg`), `icon.png` (256) and a multi-size `icon.ico` with resvg. Sizes under 40 px render
  with every filter dropped.
- `apps/overlay/build/build-overlay.mjs` runs it, copies `icon.ico` and `icon.png` into APT main's `dist/` (tray,
  overlay windows) and over the renderers' own copies in `dist/poe1/` and `dist/poe2/` (their favicon), and brands `.build/bin/electron/exile-workbench.exe` ("Exile Workbench") and
  `.build/bin/exile-workbench-daemon.exe` ("Exile Workbench daemon") through `brand-exes.mjs`.
- The Hub's `index.html` and `launcher.html` link `icon.svg` as their favicon.

To swap the icon: replace `icon.svg` and `icon-small.svg` (square viewBoxes), then run
`node apps/overlay/build/build-overlay.mjs`.
