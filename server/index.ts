import fs from 'node:fs';
import path from 'node:path';
import { startServer, type RunningServer } from './app';
import { readConfig } from './config';
import { drafterFromEnv } from './helper';
import { formatStartLine } from './log-format';
import { ignoredSettings } from './sign-in';

/** A setting that cannot work, a saved file from a newer build, a port in use: say why in one line and stop. */
function cannotStart(why: string): never {
  console.error(`Shyft Office server could not start: ${why}`);
  process.exit(1);
}

// Installed first: as process 1 in a container a signal nobody listens for is ignored, even while the office starts.
// Before the office runs there is nothing to save. After, desk claims are saved a moment after they change, so
// close() writes them out and says goodbye to every page; if that hangs, the process still ends within 10 s.
let server: RunningServer | undefined;
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (!server) process.exit(0);
    if (stopping) process.exit(1); // a second signal: stop now
    stopping = true;
    setTimeout(() => process.exit(1), 10_000).unref();
    void server.close().then(() => process.exit(0));
  });
}

const root = path.resolve(import.meta.dirname, '..');
const read = readConfig(process.env, root);
if (!read.ok) cannotStart(read.errors.join('; '));
const config = read.config;

// The data folder must exist and take writes. A real write, not an access check: that passes for root and is wrong
// on some volumes.
try {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const probe = path.join(config.dataDir, `.write-check-${process.pid}`);
  fs.writeFileSync(probe, '');
  fs.rmSync(probe);
} catch (err) {
  cannotStart(`the data folder ${config.dataDir} cannot be written (${(err as Error).message})`);
}

const version = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.0.0';
const helper = drafterFromEnv();
try {
  server = await startServer({
    port: config.port,
    distDir: path.join(root, 'dist'),
    dataDir: config.dataDir,
    spritesDir: config.spritesDir,
    quakeDir: config.quakeDir,
    startOffice: config.startOffice,
    adminToken: config.adminToken,
    allowedOrigins: config.allowedOrigins,
    ice: config.ice,
    turn: config.turn,
    trustProxy: config.trustProxy,
    logNames: config.logNames,
    publicUrl: config.publicUrl,
    frameAncestors: config.frameAncestors,
    maxSockets: config.maxSockets,
    maxSocketsPerAddress: config.maxSocketsPerAddress,
    version,
    revision: config.revision,
    // The item helper is only available when an admin has set ITEM_AI_KEY (see README, Furnishing the office).
    drafter: helper.drafter,
    helperTimeoutMs: helper.timeoutMs,
    clock: { startAt: config.fakeDate, hemisphere: config.hemisphere },
    signIn: config.signIn,
    reservationApps: config.reservationApps,
  });
} catch (err) {
  cannotStart((err as Error).message);
}
console.log(formatStartLine(config, { port: server.port, version, helper: Boolean(helper.drafter), startedWith: server.startedWith, ignored: ignoredSettings(process.env) }));

// Once the office is running, an unexpected error is logged and the office keeps serving: nothing would restart it.
// (Here and not in startServer: tests start many servers in one process and must still see real errors.)
process.on('uncaughtException', (err) => console.error('Unexpected error (the office keeps running):', err));
process.on('unhandledRejection', (reason) => console.error('Unhandled promise rejection (the office keeps running):', reason));
