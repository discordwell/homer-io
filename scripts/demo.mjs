#!/usr/bin/env node
/**
 * npm run demo                 Homer with a flower shop at work, on this computer
 * npm run demo -- --no-server  only the public demo, without Docker
 * npm run demo -- --clean      forget its database
 *
 * Uses only what Node brings: in a fresh clone nothing is installed yet.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const ROOT = resolve(import.meta.dirname, '..');
const NODE_NEEDED = [22, 12];
const EMAIL = 'you@flowershop.test';
const alone = process.argv.includes('--no-server');
// Named after the folder, so that two clones do not share a database.
const ID = `homer-demo-${createHash('sha1').update(ROOT).digest('hex').slice(0, 6)}`;
const DATABASE = `${ID}-postgres`;
const CACHE = `${ID}-redis`;
const LOGS = join(ROOT, 'node_modules/.cache/homer-demo');

const began = Date.now();
const children = new Map();
let stopping = false;

const say = (text = '') => console.log(text ? `  ${text}` : '');

function fail(...lines) {
  say();
  for (const line of lines) say(line);
  say();
  return stop(1);
}

// ---- What the computer has ----

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > NODE_NEEDED[0] || (major === NODE_NEEDED[0] && minor >= NODE_NEEDED[1])) return;
  say(`Homer needs Node ${NODE_NEEDED.join('.')} or newer. This is Node ${process.versions.node}.`);
  say('Get it at https://nodejs.org');
  process.exit(1);
}

function checkDocker() {
  const { error, status } = spawnSync('docker', ['info'], { stdio: 'ignore' });
  if (!error && status === 0) return;
  say(error ? 'Docker is missing. Get it at https://docs.docker.com/get-docker' : 'Docker is installed but does not answer. Start it and try again.');
  say('Without Docker you can look at the public demo: npm run demo -- --no-server');
  process.exit(1);
}

const answers = (port, host) => new Promise((done) => {
  const socket = connect({ port, host, timeout: 500 });
  const end = (yes) => { socket.destroy(); done(yes); };
  socket.on('connect', () => end(true)).on('error', () => end(false)).on('timeout', () => end(false));
});
const canListen = (port) => new Promise((done) => {
  const server = createServer().on('error', () => done(false)).listen(port, () => server.close(() => done(true)));
});

const given = new Set();
async function freePort(wanted) {
  for (let port = wanted; port < wanted + 50; port++) {
    if (given.has(port) || await answers(port, '127.0.0.1') || await answers(port, '::1') || !await canListen(port)) continue;
    given.add(port);
    return port;
  }
  throw new Error(`No free port from ${wanted} on`);
}

// ---- Running things ----

function run(command, args, options = {}) {
  return new Promise((done, broken) => {
    let output = '';
    const child = spawn(command, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && command === 'npm', ...options });
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', broken);
    child.on('exit', (code) => (code === 0 ? done(output) : broken(new Error(output.trim().split('\n').slice(-15).join('\n') || `${command} ended with ${code}`))));
  });
}
const node = (args, cwd, env) => run(process.execPath, args, { cwd: join(ROOT, cwd), env });

/** Starts something that stays, with its words in a file. */
function keep(name, args, cwd, env) {
  mkdirSync(LOGS, { recursive: true });
  const log = join(LOGS, `${name}.log`);
  const file = openSync(log, 'w');
  const child = spawn(process.execPath, args, { cwd: join(ROOT, cwd), env, stdio: ['ignore', file, file] });
  children.set(name, child);
  child.on('exit', () => {
    children.delete(name);
    if (!stopping) fail(`The ${name} stopped. Its last words, from ${log}:`, '', ...readFileSync(log, 'utf8').trim().split('\n').slice(-15));
  });
  return log;
}

async function until(what, check, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end && !stopping) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!stopping) throw new Error(`${what} does not answer. Its log is in ${LOGS}`);
}
const ok = async (url) => (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok;

async function step(label, work) {
  const start = Date.now();
  const live = process.stdout.isTTY;
  const line = (mark) => `  ${mark} ${label.padEnd(22)}${((Date.now() - start) / 1000).toFixed(0).padStart(4)} s`;
  const timer = live && setInterval(() => process.stdout.write(`\r${line('·')}`), 200);
  const finish = (mark) => {
    clearInterval(timer);
    if (!stopping) process.stdout.write(`${live ? '\r' : ''}${line(mark)}\n`);
  };
  try {
    const result = await work();
    finish('✓');
    return result;
  } catch (err) {
    finish('✗');
    throw err;
  }
}

// ---- The parts ----

const BIN = { tsx: 'tsx/dist/cli.mjs', tsc: 'typescript/bin/tsc', vite: 'vite/bin/vite.js' };
const bin = (name) => join(ROOT, 'node_modules', BIN[name]);

async function install() {
  const needed = [BIN.tsx, BIN.tsc, BIN.vite, ...(alone ? [] : ['fastify/package.json', 'bullmq/package.json'])];
  if (needed.every((m) => existsSync(join(ROOT, 'node_modules', m)))) return;
  // Not the phone app, the command line or the linters: the demo does not need them.
  const parts = ['shared', 'web', ...(alone ? [] : ['api', 'worker'])].flatMap((p) => ['-w', `@homer-io/${p}`]);
  await step('Packages', () => run('npm', ['ci', ...parts, '--no-audit', '--no-fund']));
}

const newest = (folder) => Math.max(0, ...readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile()).map((f) => statSync(join(f.parentPath, f.name)).mtimeMs));

async function buildShared() {
  const dist = join(ROOT, 'packages/shared/dist');
  if (existsSync(join(dist, 'index.js')) && newest(dist) > newest(join(ROOT, 'packages/shared/src'))) return;
  await step('Shared code', () => node([bin('tsc')], 'packages/shared'));
}

async function startDatabase(ports) {
  await run('docker', ['rm', '-f', DATABASE, CACHE]).catch(() => {});
  await Promise.all([
    run('docker', ['run', '-d', '--rm', '--name', DATABASE, '-p', `127.0.0.1:${ports.database}:5432`, '-v', `${DATABASE}:/var/lib/postgresql/data`,
      '-e', 'POSTGRES_USER=homer', '-e', 'POSTGRES_PASSWORD=homer', '-e', 'POSTGRES_DB=homer', 'postgres:16-alpine']),
    run('docker', ['run', '-d', '--rm', '--name', CACHE, '-p', `127.0.0.1:${ports.cache}:6379`, 'redis:7-alpine']),
  ]);
  // Over TCP: while it sets itself up, Postgres answers inside its container only.
  await until('Postgres', () => run('docker', ['exec', DATABASE, 'pg_isready', '-h', '127.0.0.1', '-U', 'homer', '-d', 'homer']).then(() => true));
}

/**
 * Plans are drawn on real streets when a street router answers. Nobody has one
 * at hand, so the demo asks the public one of the OSRM project, as its terms
 * allow for trying things out. It gets map positions, no names or addresses.
 */
const PUBLIC_ROUTER = 'https://router.project-osrm.org';
async function streetRouter(known) {
  if (process.env.OSRM_URL || known) return process.env.OSRM_URL || known;
  const ok = await fetch(`${PUBLIC_ROUTER}/nearest/v1/driving/-122.42,37.77`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
  return ok ? PUBLIC_ROUTER : '';
}

/** What the servers are told. A `.env` is written once; one that exists stays, and its database is left alone. */
async function settings(ports) {
  const file = join(ROOT, '.env');
  const web = `http://localhost:${ports.web}`;
  const here = {
    DATABASE_URL: `postgresql://homer:homer@localhost:${ports.database}/homer`,
    REDIS_URL: `redis://localhost:${ports.cache}`,
    CORS_ORIGIN: web,
    APP_FRONTEND_URL: web,
    APP_API_URL: web,
    PORT: String(ports.api),
  };
  const secrets = { JWT_SECRET: randomBytes(48).toString('hex'), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex') };
  if (!existsSync(file)) {
    const values = { ...here, ...secrets, OSRM_URL: '' };
    const text = readFileSync(join(ROOT, '.env.example'), 'utf8').replace(/^([A-Z_]+)=.*$/gm, (line, key) => (key in values ? `${key}=${values[key]}` : line));
    writeFileSync(file, text, { mode: 0o600 });
    say('✓ Wrote .env with new secrets');
  }
  const known = parseEnv(readFileSync(file, 'utf8'));
  const missing = Object.fromEntries(Object.entries(secrets).filter(([key]) => !known[key]));
  // A key in the shell belongs to something else there and would be charged. Only one in `.env` is meant for Homer.
  const { ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, ...shell } = process.env;
  return { ...shell, ...missing, ...here, OSRM_URL: await streetRouter(known.OSRM_URL), API_URL: `http://localhost:${ports.api}`, NODE_ENV: 'development' };
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  const left = [...children.values()];
  for (const child of left) child.kill('SIGTERM');
  const gone = Promise.all(left.map((c) => new Promise((done) => { c.on('exit', done); })));
  await Promise.all([
    Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]),
    alone ? undefined : run('docker', ['stop', '-t', '5', DATABASE, CACHE]).catch(() => {}),
  ]);
  for (const child of children.values()) child.kill('SIGKILL');
  process.exit(code);
}

let asked = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (asked) process.exit(1);
    asked = true;
    say('\n  Stopping.');
    stop();
  });
}

// ---- The demo ----

async function main() {
  checkNode();
  if (!alone) checkDocker();
  if (process.argv.includes('--clean')) {
    await run('docker', ['rm', '-f', DATABASE, CACHE]).catch(() => {});
    await run('docker', ['volume', 'rm', '-f', DATABASE]);
    return say('The demo database is gone.');
  }
  say();

  const ports = { web: await freePort(3001) };
  const web = `http://localhost:${ports.web}`;

  if (alone) {
    await install();
    await buildShared();
    await step('Web', async () => {
      keep('web', [bin('vite'), '--port', String(ports.web), '--strictPort'], 'packages/web', process.env);
      await until('The web server', () => ok(web));
    });
    say();
    say(`The public demo   ${web}/demo`);
  } else {
    ports.api = await freePort(3000);
    ports.database = await freePort(5432);
    ports.cache = await freePort(6379);
    const env = await settings(ports);
    const envFile = '--env-file-if-exists=../../.env';

    await Promise.all([install().then(buildShared), step('Postgres and Redis', () => startDatabase(ports))]);
    await step('Tables', () => node([bin('tsx'), envFile, 'src/lib/db/migrate.ts'], 'packages/api', env));
    await step('API, worker and web', async () => {
      keep('API', [bin('tsx'), 'watch', envFile, 'src/server.ts'], 'packages/api', env);
      const words = keep('worker', [bin('tsx'), 'watch', '--tsconfig', 'tsconfig.dev.json', envFile, 'src/index.ts'], 'packages/worker', env);
      keep('web', [bin('vite'), '--port', String(ports.web), '--strictPort'], 'packages/web', env);
      await Promise.all([
        until('The API', () => ok(`http://localhost:${ports.api}/health`)),
        until('The worker', async () => readFileSync(words, 'utf8').includes('Worker started')),
        until('The web server', () => ok(web)),
      ]);
    });
    await step('A flower shop', async () => {
      const made = await fetch(`http://localhost:${ports.api}/api/auth/demo-session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
      if (!made.ok) throw new Error(`The sample workspace could not be made: ${await made.text()}`);
    });
    say();
    say(`The flower shop at work   ${web}/enter?as=${EMAIL}`);
    say(`The public demo           ${web}/demo`);
  }
  say();
  say(`Ready after ${Math.round((Date.now() - began) / 1000)} s. Ctrl-C stops it, the same command starts it again.`);
}

main().catch((err) => { if (!stopping) return fail('That did not work.', '', ...String(err.message).split('\n')); });
