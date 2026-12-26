# vision-grade

Grades the screen reader's rule over labelled frames (S39 AC16). It is not in the gate: the frames are the user's own
screens and stay outside the repository. It reads two files and the vendored item tables, writes nothing, sends nothing
and prints names and numbers only.

## Command

Run from the repo root.

```text
node tools/vision-grade/src/main.ts --targets <targets.json> --lines <lines.json> [--frames]
```

- `--targets`: the labels, one object per frame: `set` (`glassA`, `glassB`, `poe2list`), `id`, and `cursor`, `kind`,
  `name`, `conf` for a glass frame or `rows` (`[count, name]`) for a list.
- `--lines`: what the recogniser read, `"<set>:<id>"` to `[x, y, w, h, text]` per line, in a window 1440 lines high.
- `--frames`: every frame's verdict above the counts.

`good` is the labelled name, or a refusal where the label says no name can be read. `wrong` is another name or a wrong
count. `refused` is a "not sure" over a name that is there. Exit 0 = graded, 2 = did not run.
