// Run by the packed node.exe, never by the checkout's (S38 R8): loads every native module of the packed daemon from the daemon's own folder and uses each once. Usage: node native-probe.cjs <daemon folder> <a new database file>. Prints one line per module; anything wrong is an uncaught error, exit 1.
const probe = async () => {
  const { default: console } = await import('node:console');
  const { createRequire } = await import('node:module');
  const { join } = await import('node:path');
  const { default: process } = await import('node:process');
  const [daemonDir = '', database = ''] = process.argv.slice(2);
  const modules = join(daemonDir, 'node_modules');
  const fromDaemon = createRequire(join(daemonDir, 'daemon.mjs'));
  /** A copy found elsewhere (NODE_PATH) would hide a missing one. @param {string} name */
  const load = (name) => {
    const path = fromDaemon.resolve(name);
    if (!path.startsWith(modules)) {
      throw new Error(`${name} came from ${path}`);
    }
    return fromDaemon(path);
  };

  const Sqlite = load('better-sqlite3');
  const db = new Sqlite(database);
  console.log(`better-sqlite3 ${db.prepare('SELECT sqlite_version() AS v').get().v}`);
  db.close();

  // By its file: the copy ships koffi's ES module alone.
  const { default: koffi } = load(join(modules, 'koffi', 'index.js'));
  const processId = koffi.load('kernel32.dll').func('uint32_t __stdcall GetCurrentProcessId()');
  if (processId() !== process.pid) {
    throw new Error('koffi called GetCurrentProcessId and got another process');
  }
  console.log(`koffi ${koffi.version}`);

  const duckdb = load('@duckdb/node-api');
  const instance = await duckdb.DuckDBInstance.create(':memory:');
  const connection = await instance.connect();
  const answer = await connection.runAndReadAll('SELECT 6 * 7 AS answer');
  if (Number(answer.getRows()[0][0]) !== 42) {
    throw new Error('DuckDB answered something else than 42');
  }
  console.log(`duckdb ${duckdb.version()}`);
};

void probe();
