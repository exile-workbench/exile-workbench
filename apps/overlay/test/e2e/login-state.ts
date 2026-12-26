// What the login window's e2e test and its Electron entry (login-main.ts) hand each other: the run's settings, the state file and the command file. Test code only.
import { z } from 'zod';

/** What the test asks of main through `<home>/command`: the Log in button, the window's close button, the app's quit. */
export const CommandSchema = z.enum(['open', 'close', 'quit', 'devtools']);
export type Command = z.infer<typeof CommandSchema>;

export const LoginRunSchema = z.strictObject({
  home: z.string(),
  /** The fake daemon's port; its token is `<home>/daemon-token`. */
  port: z.number(),
  /** The window's waits run this many times faster. */
  hurry: z.number(),
  places: z.strictObject({
    site: z.string(),
    loginUrl: z.string(),
    siteOrigins: z.array(z.string()),
    providerOrigins: z.array(z.string()),
  }),
  /** S16 R57: the window of a plugin's identity through the stub proxy; absent = home's window. */
  identity: z
    .strictObject({
      plugin: z.string(),
      id: z.string(),
      title: z.string(),
      proxyPort: z.number(),
      account: z.string(),
    })
    .exactOptional(),
});
export type LoginRun = z.infer<typeof LoginRunSchema>;

/** The preferences Electron runs a window's page with; `preload` names any preload, null is none. */
export const PowersSchema = z.object({
  sandbox: z.boolean(),
  contextIsolation: z.boolean(),
  webSecurity: z.boolean(),
  nodeIntegration: z.boolean(),
  preload: z.string().nullable().default(null),
});

export const LoginStateSchema = z.strictObject({
  windows: z.array(
    z.strictObject({
      url: z.string(),
      title: z.string(),
      powers: PowersSchema,
      /** Whether its devtools are open, after the `devtools` command asked them open. */
      devToolsOpen: z.boolean(),
    }),
  ),
  notices: z.array(z.string()),
  /** Each download the pages asked for and whether the product had refused it. */
  downloads: z.array(z.strictObject({ name: z.string(), refused: z.boolean() })),
  /** How many cookies the window's partition holds. */
  cookies: z.number(),
  /** How many cookies home's partition holds. */
  homeCookies: z.number(),
  /** The saved signals main sent. */
  saved: z.number(),
  /** Calls that would have shown or focused a window, each refused. */
  shown: z.number(),
  /** Windows that became visible by another way. */
  visible: z.number(),
  /** The devtools commands main ran. */
  devtools: z.number(),
  /** Whether the devtools command's plain control window got its devtools open. */
  devtoolsControl: z.boolean(),
});
export type LoginState = z.infer<typeof LoginStateSchema>;
