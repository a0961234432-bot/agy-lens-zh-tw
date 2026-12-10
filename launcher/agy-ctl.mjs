import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const APP_ID = 'agy-lens-zh-tw';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 9751;
export const RESERVED_PORTS = Object.freeze(new Set([9749, 9750]));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_STATE_FILE = path.join(PROJECT_ROOT, 'state.json');

export function validatePort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const err = new Error(`Invalid port "${port}": must be an integer between 1 and 65535.`);
    err.exitCode = 2;
    throw err;
  }
  if (RESERVED_PORTS.has(port)) {
    const err = new Error(`Port ${port} is reserved (9749=codebase-memory-mcp, 9750=cbm-lens-zh-tw).`);
    err.exitCode = 2;
    throw err;
  }
  return port;
}

export function parseArgs(argv) {
  let command = null;
  let port = DEFAULT_PORT;
  let portProvided = false;
  let noBrowser = false;
  let stateFile = DEFAULT_STATE_FILE;
  let geminiRoot = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === 'start' || arg === 'stop' || arg === 'status') {
      if (command && command !== arg) {
        const err = new Error(`Conflicting commands: "${command}" and "${arg}".`);
        err.exitCode = 2;
        throw err;
      }
      command = arg;
    } else if (arg === '--start' || arg === '--stop' || arg === '--status') {
      const cmd = arg.slice(2);
      if (command && command !== cmd) {
        const err = new Error(`Conflicting commands: "${command}" and "${cmd}".`);
        err.exitCode = 2;
        throw err;
      }
      command = cmd;
    } else if (arg === '--no-browser') {
      noBrowser = true;
    } else if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg === '--port' ? argv[++i] : arg.slice('--port='.length);
      if (raw === undefined || !/^\d+$/.test(raw)) {
        const err = new Error(`Invalid --port value: "${raw ?? ''}".`);
        err.exitCode = 2;
        throw err;
      }
      port = Number.parseInt(raw, 10);
      portProvided = true;
    } else if (arg === '--state-file' || arg.startsWith('--state-file=')) {
      const raw = arg === '--state-file' ? argv[++i] : arg.slice('--state-file='.length);
      if (!raw) {
        const err = new Error('Missing value for --state-file.');
        err.exitCode = 2;
        throw err;
      }
      stateFile = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(PROJECT_ROOT, raw);
    } else if (arg === '--gemini-root' || arg.startsWith('--gemini-root=')) {
      const raw = arg === '--gemini-root' ? argv[++i] : arg.slice('--gemini-root='.length);
      if (!raw) {
        const err = new Error('Missing value for --gemini-root.');
        err.exitCode = 2;
        throw err;
      }
      geminiRoot = path.resolve(raw);
    } else if (arg === '--help' || arg === '-h') {
      command = 'help';
    } else {
      const err = new Error(`Unknown argument: "${arg}".`);
      err.exitCode = 2;
      throw err;
    }
  }

  if (!command) {
    command = 'status';
  }
  if (command !== 'help') {
    validatePort(port);
  }
  return { command, port, portProvided, noBrowser, stateFile, geminiRoot };
}

export function probeHealth(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: DEFAULT_HOST,
        port,
        path: '/api/health',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          const isAgy = res.statusCode === 200 && Boolean(body && body.ok === true && body.app === APP_ID);
          resolve({
            reachable: true,
            statusCode: res.statusCode ?? 0,
            body,
            isAgy,
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('HTTP health probe timeout'));
    });

    req.on('error', (err) => {
      const code = err?.code || '';
      if (code === 'ECONNREFUSED') {
        resolve({ reachable: false, refused: true, error: code });
      } else {
        // E.g. ECONNRESET / HPE_* / timeout could mean a non-HTTP listener holds the port.
        resolve({ reachable: false, refused: false, error: code || err.message });
      }
    });

    req.end();
  });
}

export function isPortOpen(port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: DEFAULT_HOST, port });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export function readStateFile(stateFile) {
  try {
    if (!fs.existsSync(stateFile)) return null;
    const raw = fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeStateFileAtomic(stateFile, state) {
  const dir = path.dirname(stateFile);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
  const json = `${JSON.stringify(state, null, 2)}\n`;
  fs.writeFileSync(tmpFile, json, { encoding: 'utf8' });
  fs.renameSync(tmpFile, stateFile);
}

export function removeStateFile(stateFile) {
  try {
    fs.rmSync(stateFile, { force: true });
  } catch {
    // ignore cleanup failure
  }
}

export function openBrowserUrl(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', url], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [url], {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();
}

export function verifyPidIsAgyNode(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  if (process.platform !== 'win32') {
    return false;
  }
  try {
    const psCmd = `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object Name,CommandLine | ConvertTo-Json -Compress`;
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();

    if (!output) {
      return false;
    }
    const info = JSON.parse(output);
    const proc = Array.isArray(info) ? info[0] : info;
    if (!proc || typeof proc !== 'object') {
      return false;
    }
    const name = String(proc.Name || '');
    const cmdLine = String(proc.CommandLine || '');
    return /^node(\.exe)?$/i.test(name) && /server[/\\]app\.mjs/i.test(cmdLine);
  } catch {
    return false;
  }
}

function sendShutdownRequest(port, shutdownToken, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: DEFAULT_HOST,
        port,
        path: '/api/admin/shutdown',
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'X-AGY-Shutdown-Token': shutdownToken,
          'Content-Length': '0',
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          resolve({ ok: res.statusCode === 200, statusCode: res.statusCode ?? 0 });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Shutdown request timeout'));
    });
    req.on('error', (err) => {
      resolve({ ok: false, statusCode: 0, error: err.message });
    });
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function cmdStart({ port, noBrowser, stateFile, geminiRoot }) {
  validatePort(port);

  const existing = await probeHealth(port, 1000);
  if (existing.reachable) {
    if (existing.isAgy) {
      const url = `http://${DEFAULT_HOST}:${port}`;
      console.log(`[agy-lens-zh-tw] Already running at ${url} (pid=${existing.body?.pid ?? 'unknown'}).`);
      if (!noBrowser) {
        openBrowserUrl(url);
      }
      return 0;
    }
    const otherApp = existing.body?.app || `HTTP ${existing.statusCode}`;
    console.error(`[agy-lens-zh-tw] ERROR: Port ${port} is occupied by another service (${otherApp}); refusing to overwrite or kill it.`);
    return 1;
  }

  if (!existing.refused && (await isPortOpen(port, 400))) {
    console.error(`[agy-lens-zh-tw] ERROR: Port ${port} is already bound by a non-AGY listener; refusing to start.`);
    return 1;
  }

  const serverEntry = path.join(PROJECT_ROOT, 'server', 'app.mjs');
  if (!fs.existsSync(serverEntry)) {
    console.error(`[agy-lens-zh-tw] ERROR: Server entrypoint not found: ${serverEntry}`);
    return 1;
  }

  const shutdownToken = crypto.randomBytes(24).toString('hex');
  const args = [serverEntry, '--host', DEFAULT_HOST, '--port', String(port)];
  if (geminiRoot) {
    args.push('--gemini-root', geminiRoot);
  }

  let childExited = false;
  let childExitCode = null;

  const child = spawn(process.execPath, args, {
    cwd: PROJECT_ROOT,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      AGY_SHUTDOWN_TOKEN: shutdownToken,
    },
  });

  child.once('exit', (code) => {
    childExited = true;
    childExitCode = code;
  });
  child.unref();

  const deadline = Date.now() + 10_000;
  let healthy = null;
  while (Date.now() < deadline) {
    const probe = await probeHealth(port, 500);
    if (probe.reachable && probe.isAgy) {
      healthy = probe;
      break;
    }
    if (probe.reachable && !probe.isAgy) {
      console.error(`[agy-lens-zh-tw] ERROR: Port ${port} responded with non-AGY service during startup.`);
      return 1;
    }
    if (childExited) {
      console.error(`[agy-lens-zh-tw] ERROR: Server exited prematurely with code ${childExitCode}.`);
      return typeof childExitCode === 'number' && childExitCode !== 0 ? childExitCode : 1;
    }
    await sleep(150);
  }

  if (!healthy) {
    console.error(`[agy-lens-zh-tw] ERROR: Timed out waiting for http://${DEFAULT_HOST}:${port}/api/health.`);
    return 1;
  }

  const pid = Number.isInteger(healthy.body?.pid) ? healthy.body.pid : child.pid;
  writeStateFileAtomic(stateFile, {
    pid,
    port,
    host: DEFAULT_HOST,
    shutdownToken,
    startedAt: new Date().toISOString(),
    app: APP_ID,
  });

  const url = `http://${DEFAULT_HOST}:${port}`;
  console.log(`[agy-lens-zh-tw] Started at ${url} (pid=${pid}).`);
  if (!noBrowser) {
    openBrowserUrl(url);
  }
  return 0;
}

export async function cmdStop({ port, portProvided, stateFile }) {
  validatePort(port);
  const state = readStateFile(stateFile);
  const targetPort = !portProvided && state && Number.isInteger(state.port) && !RESERVED_PORTS.has(state.port)
    ? state.port
    : port;
  validatePort(targetPort);

  const probe = await probeHealth(targetPort, 800);
  if (probe.reachable && !probe.isAgy) {
    console.error(`[agy-lens-zh-tw] ERROR: Port ${targetPort} belongs to another service (${probe.body?.app || `HTTP ${probe.statusCode}`}); refusing to stop it.`);
    return 1;
  }

  let stoppedCleanly = false;
  const token = typeof state?.shutdownToken === 'string' ? state.shutdownToken : '';

  if (probe.reachable && probe.isAgy && token) {
    const res = await sendShutdownRequest(targetPort, token, 2000);
    if (res.ok) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (!(await isPortOpen(targetPort, 250))) {
          stoppedCleanly = true;
          break;
        }
        await sleep(150);
      }
    }
  }

  if (!stoppedCleanly && state && Number.isInteger(state.pid)) {
    if (verifyPidIsAgyNode(state.pid)) {
      try {
        process.kill(state.pid);
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          if (!(await isPortOpen(targetPort, 250))) {
            break;
          }
          await sleep(150);
        }
        stoppedCleanly = true;
      } catch {
        // Process already exited
      }
    }
  }

  removeStateFile(stateFile);

  if (stoppedCleanly) {
    console.log(`[agy-lens-zh-tw] Stopped server on http://${DEFAULT_HOST}:${targetPort}.`);
  } else if (!probe.reachable) {
    if (!probe.refused && (await isPortOpen(targetPort, 400))) {
      console.error(`[agy-lens-zh-tw] ERROR: Port ${targetPort} is bound by another/unresponsive listener; refusing to stop it.`);
      return 1;
    }
    console.log(`[agy-lens-zh-tw] Server on port ${targetPort} is not running.`);
  } else {
    console.error(`[agy-lens-zh-tw] WARNING: Could not confirm shutdown of port ${targetPort} (missing valid shutdownToken or process mismatch).`);
    return 1;
  }
  return 0;
}

export async function cmdStatus({ port, portProvided, stateFile }) {
  validatePort(port);
  const state = readStateFile(stateFile);
  const targetPort = !portProvided && state && Number.isInteger(state.port) && !RESERVED_PORTS.has(state.port)
    ? state.port
    : port;
  validatePort(targetPort);

  const probe = await probeHealth(targetPort, 800);
  if (probe.reachable && probe.isAgy) {
    const pid = probe.body?.pid ?? state?.pid ?? 'unknown';
    const uptime = probe.body?.uptimeSeconds ?? 'unknown';
    console.log(`Status:  RUNNING (app=${APP_ID})`);
    console.log(`URL:     http://${DEFAULT_HOST}:${targetPort}`);
    console.log(`PID:     ${pid}`);
    console.log(`Uptime:  ${uptime}s`);
    console.log(`State:   ${state ? stateFile : 'absent'}`);
    return 0;
  }

  if (probe.reachable) {
    console.log(`Status:  OCCUPIED by another service (${probe.body?.app || `HTTP ${probe.statusCode}`}) on port ${targetPort}`);
    console.log(`State:   ${state ? stateFile : 'absent'}`);
    return 1;
  }

  console.log(`Status:  STOPPED (port ${targetPort})`);
  if (state) {
    console.log(`State:   stale state file present at ${stateFile} (pid=${state.pid ?? 'unknown'})`);
  } else {
    console.log('State:   none');
  }
  return 0;
}

function printUsage() {
  console.log('Usage: node launcher/agy-ctl.mjs <start|stop|status> [--port 9751] [--no-browser] [--state-file <path>]');
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[agy-lens-zh-tw] ${err.message}`);
    process.exit(err.exitCode || 2);
  }

  if (opts.command === 'help') {
    printUsage();
    process.exit(0);
  }

  let code = 0;
  if (opts.command === 'start') {
    code = await cmdStart(opts);
  } else if (opts.command === 'stop') {
    code = await cmdStop(opts);
  } else if (opts.command === 'status') {
    code = await cmdStatus(opts);
  }
  process.exit(code);
}

function isMainEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = path.resolve(__filename);
    const entryPath = path.resolve(process.argv[1]);
    return process.platform === 'win32'
      ? selfPath.toLowerCase() === entryPath.toLowerCase()
      : selfPath === entryPath;
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  main().catch((err) => {
    console.error(`[agy-lens-zh-tw] Fatal error: ${err?.message || err}`);
    process.exit(err?.exitCode || 1);
  });
}
