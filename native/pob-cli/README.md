# ew-pob

The command line of the daemon's pob module (S40 R25, R26, D-S40-7). One call: ask the daemon for its commands, read
the command line by that command's JSON schema, run it, print the answer. It holds no command and no logic of the module.

```
ew-pob help
ew-pob help load
ew-pob load --file .\build.xml
ew-pob change --build_id b0123456789ab --changes '{"kind":"config","option":"enemyLevel","value":80}'
Get-Content args.json | ew-pob change --args -
```

## Exit codes

| Code | Means                                                           | Where the words go                   |
| ---- | --------------------------------------------------------------- | ------------------------------------ |
| 0    | answered                                                        | stdout: the text, or `--json`'s data |
| 1    | refused: by the daemon, or by its list before a run             | stderr: `<code>: <message>`, `hint:` |
| 2    | did not run: no daemon, no token, the module off, no pob answer | stderr: `did not run: <why>`         |

## What the program asks of the command list

The schemas are the only thing it knows about a command, so each rule here binds whoever adds one:

- An argument that names a file or a folder has the type `string` and `"format": "path"`
  (`z.string().meta({ format: 'path' })`), or is a list of such strings. The program makes it absolute against the
  caller's folder, under `--args` too. Without the word the daemon gets the text as typed. A path deeper inside an
  object is not found.
- `json`, `args` and `help` are no argument names, `help` is no command name: the program takes them itself.
- `type`, `anyOf`, `oneOf` and `enum` are read. A `$ref` is not: its argument is taken as JSON, else as text.
- An argument that takes text and a number or yes/no reads `80` as the number and `no` as false. The text `"80"` goes
  through `--args`.
- A list is the argument repeated, or one JSON array. An object is JSON.
- What is required, a bound and a choice are the daemon's to check: it answers `bad-arguments`.

## Where the daemon is

As the overlay finds it: `%LOCALAPPDATA%\ExileWorkbench\settings.json` may name `daemon.port` (else 17860), and
`daemon-token` beside it holds the token. There is no flag and no variable of its own: a test points `LOCALAPPDATA` at
its folder. A daemon started with `--port` or `--data-dir` is not found.

It calls 127.0.0.1 alone, past any proxy, and follows no redirect. No message holds the token. Limits: 5 s for the
connection, 10 s for the list, none for a command, which may wait behind others. A daemon that dies ends it at once, and
Ctrl+C ends the work in the daemon.
