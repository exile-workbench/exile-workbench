// The isolated desktop: a Windows Sandbox config (.wsb) and its logon script. The repo is mapped read-only (the pinned
// tools/node and the overlay's Electron dist come with it), one output folder read-write; the logon script sets
// EW_SIM_ISOLATED=1, runs every scenario, writes run.log, the reports and exit-code.txt there, then shuts the sandbox down.

/** Where the two mapped folders appear inside the sandbox. */
export const SANDBOX_REPO = 'C:\\ew\\repo';
export const SANDBOX_OUT = 'C:\\ew\\out';
export const LOGON_FILE = 'logon.cmd';
export const EXIT_FILE = 'exit-code.txt';
export const RUNS_DIR = 'runs';

const xml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The .wsb: no network (the run talks on loopback only), no clipboard sharing with the host, no printer, the repo read-only, the output folder read-write. */
export const wsbConfig = (opts: { readonly repo: string; readonly out: string }): string =>
  [
    '<Configuration>',
    '  <Networking>Disable</Networking>',
    '  <ClipboardRedirection>Disable</ClipboardRedirection>',
    '  <PrinterRedirection>Disable</PrinterRedirection>',
    '  <AudioInput>Disable</AudioInput>',
    '  <VideoInput>Disable</VideoInput>',
    '  <MappedFolders>',
    '    <MappedFolder>',
    `      <HostFolder>${xml(opts.repo)}</HostFolder>`,
    `      <SandboxFolder>${SANDBOX_REPO}</SandboxFolder>`,
    '      <ReadOnly>true</ReadOnly>',
    '    </MappedFolder>',
    '    <MappedFolder>',
    `      <HostFolder>${xml(opts.out)}</HostFolder>`,
    `      <SandboxFolder>${SANDBOX_OUT}</SandboxFolder>`,
    '      <ReadOnly>false</ReadOnly>',
    '    </MappedFolder>',
    '  </MappedFolders>',
    '  <LogonCommand>',
    `    <Command>cmd.exe /c ${SANDBOX_OUT}\\${LOGON_FILE}</Command>`,
    '  </LogonCommand>',
    '</Configuration>',
    '',
  ].join('\r\n');

/** The logon script: CRLF, the exit code of run.ts into exit-code.txt, then the sandbox closes itself. */
export const logonScript = (): string =>
  [
    '@echo off',
    'set EW_SIM_ISOLATED=1',
    `"${SANDBOX_REPO}\\tools\\node\\node.exe" "${SANDBOX_REPO}\\apps\\overlay\\sim\\run.ts" --all --repo ${SANDBOX_REPO} --out ${SANDBOX_OUT}\\${RUNS_DIR} > ${SANDBOX_OUT}\\run.log 2>&1`,
    `echo %ERRORLEVEL%> ${SANDBOX_OUT}\\${EXIT_FILE}`,
    'shutdown /s /t 5',
    '',
  ].join('\r\n');
