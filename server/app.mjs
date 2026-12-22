import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SUPPORTED_FLAVORS,
  assertSafeConversationId,
  assertSafeFlavor,
  discoverFlavors,
  getGeminiRoot,
  resolveArtifactPath,
  resolveConversationDir,
} from '../core/paths.mjs';
import {
  getConversationSummary,
  listConversations,
  searchConversationsFts,
} from '../core/db.mjs';
import { computeGlobalTokenStats } from '../core/token-stats.mjs';
import {
  computeMetrics1C,
  createTranscriptState,
  deriveActivePhase,
  parseTranscriptIncremental,
  readFullStepByLine,
  readStepOutput,
} from '../core/transcript-parser.mjs';
import { buildSubagentHierarchy, readMessages, readSwarm } from '../core/swarm-reader.mjs';
import { listSnapshots, readSnapshotDiff } from '../core/snapshot-reader.mjs';
import { createWatcher } from '../core/watcher.mjs';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 9751;
export const RESERVED_PORTS = Object.freeze(new Set([9749, 9750]));
export const CSP_HEADER =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const APP_NAME = 'agy-lens-zh-tw';
const APP_VERSION = '0.1.0';
const MAX_TRANSCRIPT_CACHE = 64;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..', 'web');

const STATIC_ASSETS = Object.freeze({
  '/': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
  '/pixel-stage.js': { file: 'pixel-stage.js', contentType: 'application/javascript; charset=utf-8' },
  '/stage-anim.js': { file: 'stage-anim.js', contentType: 'application/javascript; charset=utf-8' },
  '/stage-scenery.js': { file: 'stage-scenery.js', contentType: 'application/javascript; charset=utf-8' },
  '/chiptune-sfx.js': { file: 'chiptune-sfx.js', contentType: 'application/javascript; charset=utf-8' },
  '/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
});

const SAFE_ARTIFACT_MIME = Object.freeze({
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});

export function assertBindAllowed(host, port) {
  if (host !== DEFAULT_HOST) {
    const err = new Error(`禁止綁定非本機迴環位址 (${String(host)})，僅允許 ${DEFAULT_HOST}`);
    err.exitCode = 2;
    err.code = 'FORBIDDEN_HOST';
    throw err;
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    const err = new Error(`無效的連接埠 (${String(port)})`);
    err.exitCode = 2;
    err.code = 'INVALID_PORT';
    throw err;
  }
  if (RESERVED_PORTS.has(port)) {
    const err = new Error(`連接埠 ${port} 為保留埠 (9749/9750)，禁止佔用`);
    err.exitCode = 2;
    err.code = 'RESERVED_PORT';
    throw err;
  }
}

function applySecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function computeEtag(bufOrStr) {
  const hash = crypto.createHash('sha256').update(bufOrStr).digest('base64url').slice(0, 24);
  return `"${hash}"`;
}

function ifNoneMatchHit(req, etag) {
  const header = req.headers['if-none-match'];
  if (!header || typeof header !== 'string') return false;
  if (header.trim() === '*') return true;
  return header
    .split(',')
    .map((v) => v.trim().replace(/^W\//, ''))
    .includes(etag);
}

function sendJson(req, res, statusCode, payload, { etagSupport = false } = {}) {
  const body = JSON.stringify(payload);
  applySecurityHeaders(res);
  res.setHeader('Cache-Control', 'no-cache');

  if (etagSupport && statusCode === 200) {
    const etag = computeEtag(body);
    res.setHeader('ETag', etag);
    if (ifNoneMatchHit(req, etag)) {
      res.writeHead(304);
      res.end();
      return;
    }
  }

  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function sendError(req, res, statusCode, errorCode, message, extra = {}) {
  sendJson(req, res, statusCode, {
    ok: false,
    error: errorCode,
    message,
    ...extra,
  });
}

function safeDecodeComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return null;
  }
}

function parseNonNegInt(raw, fallback = null) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(String(raw))) return NaN;
  return Number.parseInt(String(raw), 10);
}

function resolveArtifactMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html' || ext === '.htm' || ext === '.svg') {
    return 'text/plain; charset=utf-8';
  }
  return SAFE_ARTIFACT_MIME[ext] || 'text/plain; charset=utf-8';
}

function safeReadJsonFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function listConversationArtifacts(convDir) {
  let rootStat;
  try {
    rootStat = fs.statSync(convDir);
  } catch {
    return { available: false, files: [], recentFiles: [] };
  }
  if (!rootStat.isDirectory()) {
    return { available: false, files: [], recentFiles: [] };
  }

  const files = [];
  const metaMap = new Map();

  let topEntries = [];
  try {
    topEntries = fs.readdirSync(convDir, { withFileTypes: true });
  } catch {
    return { available: false, files: [], recentFiles: [] };
  }

  for (const entry of topEntries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.metadata.json')) {
      const targetName = entry.name.slice(0, -'.metadata.json'.length);
      const parsed = safeReadJsonFile(path.join(convDir, entry.name));
      if (parsed && typeof parsed === 'object') {
        metaMap.set(targetName, parsed);
      }
    }
  }

  for (const entry of topEntries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.metadata.json')) continue;
    try {
      const st = fs.statSync(path.join(convDir, entry.name));
      files.push({
        path: entry.name,
        name: entry.name,
        kind: 'artifact',
        size: st.size,
        mtimeMs: st.mtimeMs,
        metadata: metaMap.get(entry.name) || null,
      });
    } catch {
      // Skip unreadable file.
    }
  }

  function scanSubdir(dirPath, relPrefix, kind, depth = 0) {
    if (depth > 5) return;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dirPath, entry.name);
      const rel = `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        scanSubdir(full, rel, kind, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(full);
          files.push({
            path: rel,
            name: entry.name,
            kind,
            size: st.size,
            mtimeMs: st.mtimeMs,
            metadata: null,
          });
        } catch {
          // Skip unreadable file.
        }
      }
    }
  }

  scanSubdir(path.join(convDir, 'scratch'), 'scratch', 'scratch');
  scanSubdir(path.join(convDir, '.user_uploaded'), '.user_uploaded', 'uploaded');

  const kindOrder = { artifact: 0, scratch: 1, uploaded: 2 };
  files.sort((a, b) => {
    const ka = kindOrder[a.kind] ?? 9;
    const kb = kindOrder[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    return a.path.localeCompare(b.path);
  });

  const recentFiles = [...files]
    .sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.path.localeCompare(b.path))
    .slice(0, 5);

  return { available: true, files, recentFiles };
}

function resolveConversationContext(conversationId, flavorParam, geminiRoot) {
  const safeId = assertSafeConversationId(conversationId);
  let safeFlavor = null;
  if (flavorParam !== undefined && flavorParam !== null && flavorParam !== '') {
    safeFlavor = assertSafeFlavor(flavorParam);
  }

  if (safeFlavor) {
    const summary = getConversationSummary(safeId, { geminiRoot, flavor: safeFlavor });
    const resolved = resolveConversationDir(safeFlavor, safeId, geminiRoot);
    const dirExists = fs.existsSync(resolved.convDir);
    if (!summary && !dirExists) {
      return null;
    }
    return {
      flavor: safeFlavor,
      conversationId: safeId,
      summary,
      resolved,
      dirExists,
    };
  }

  const summary = getConversationSummary(safeId, { geminiRoot });
  if (summary) {
    const resolved = resolveConversationDir(summary.flavor, safeId, geminiRoot);
    const dirExists = fs.existsSync(resolved.convDir);
    return {
      flavor: summary.flavor,
      conversationId: safeId,
      summary,
      resolved,
      dirExists,
    };
  }

  for (const fl of SUPPORTED_FLAVORS) {
    const resolved = resolveConversationDir(fl, safeId, geminiRoot);
    if (fs.existsSync(resolved.convDir)) {
      return {
        flavor: fl,
        conversationId: safeId,
        summary: null,
        resolved,
        dirExists: true,
      };
    }
  }

  return null;
}

function buildFallbackSummary(ctx) {
  return {
    flavor: ctx.flavor,
    conversation_id: ctx.conversationId,
    title: '',
    preview: '',
    step_count: 0,
    last_modified_time: null,
    lastModifiedTimeMs: null,
    workspace_uris: [],
    status: '',
    source: '',
    project_id: '',
    agent_name: '',
    parent_conversation_id: '',
    nesting_depth: 0,
    battle_id: '',
    winning_conversation_id: '',
    not_fully_idle: false,
    not_fully_idle_int: 0,
    killed: false,
    killed_int: 0,
    last_user_input_time: null,
    last_user_input_step_index: null,
    app_data_dir: '',
    group_id: '',
    orphan: true,
  };
}

function mapPathError(err) {
  if (err?.code === 'FORBIDDEN_FLAVOR' || err?.code === 'PATH_TRAVERSAL') {
    return { status: 403, code: err.code, message: err.message };
  }
  if (err?.code === 'INVALID_CONVERSATION_ID' || err?.code === 'INVALID_FLAVOR') {
    return { status: 400, code: err.code, message: err.message };
  }
  return null;
}

function timingSafeEqualToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAgyServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  geminiRoot,
  shutdownToken,
} = {}) {
  assertBindAllowed(host, port);

  const resolvedGeminiRoot = getGeminiRoot(geminiRoot);
  const resolvedToken =
    typeof shutdownToken === 'string' && shutdownToken.length > 0
      ? shutdownToken
      : crypto.randomBytes(24).toString('hex');

  const startedAtMs = Date.now();
  const transcriptCache = new Map();
  const tokenStatsFileCache = new Map();
  const sseClients = new Set();
  let heartbeatTimer = null;
  let closed = false;

  function getCachedTranscript(flavor, conversationId, transcriptPath) {
    const key = `${flavor}:${conversationId}`;
    let state = transcriptCache.get(key);
    if (!state) {
      if (transcriptCache.size >= MAX_TRANSCRIPT_CACHE) {
        const oldestKey = transcriptCache.keys().next().value;
        transcriptCache.delete(oldestKey);
      }
      state = createTranscriptState();
      transcriptCache.set(key, state);
    } else {
      transcriptCache.delete(key);
      transcriptCache.set(key, state);
    }
    const parsed = parseTranscriptIncremental(transcriptPath, state);
    return { state, parsed };
  }

  function broadcastSse(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  const watcher = createWatcher({
    geminiRoot: resolvedGeminiRoot,
    intervalMs: 1500,
    onChange(evt) {
      broadcastSse(evt.type, evt);
    },
  });

  function ensureWatcherStarted() {
    watcher.start();
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        for (const client of sseClients) {
          try {
            client.write(': ping\n\n');
          } catch {
            sseClients.delete(client);
          }
        }
      }, 25_000);
      if (typeof heartbeatTimer.unref === 'function') {
        heartbeatTimer.unref();
      }
    }
  }

  function serveStaticAsset(req, res, pathname) {
    const asset = STATIC_ASSETS[pathname];
    if (!asset) return false;

    const fullPath = path.join(WEB_ROOT, asset.file);
    let content;
    try {
      content = fs.readFileSync(fullPath);
    } catch {
      sendError(req, res, 404, 'ASSET_NOT_FOUND', `找不到靜態資源: ${asset.file}`);
      return true;
    }

    const etag = computeEtag(content);
    applySecurityHeaders(res);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', etag);

    if (ifNoneMatchHit(req, etag)) {
      res.writeHead(304);
      res.end();
      return true;
    }

    res.writeHead(200, { 'Content-Type': asset.contentType });
    res.end(content);
    return true;
  }

  async function handleRequest(req, res) {
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const rawPathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
    const rawQuery = qIdx === -1 ? '' : rawUrl.slice(qIdx + 1);
    const searchParams = new URLSearchParams(rawQuery);

    if (method === 'POST' && rawPathname === '/api/admin/shutdown') {
      const provided = req.headers['x-agy-shutdown-token'];
      if (!timingSafeEqualToken(provided, resolvedToken)) {
        sendError(req, res, 403, 'FORBIDDEN', '無效或缺少關機權杖 (X-AGY-Shutdown-Token)');
        return;
      }
      sendJson(req, res, 200, { ok: true, shuttingDown: true });
      setImmediate(() => {
        api.close().catch(() => {});
      });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendError(req, res, 405, 'METHOD_NOT_ALLOWED', '僅支援唯讀查詢方法 (GET/HEAD)');
      return;
    }

    if (rawPathname === '/api/health') {
      const flavors = discoverFlavors(resolvedGeminiRoot).map((f) => ({
        flavor: f.flavor,
        dirExists: f.dirExists,
        dbExists: f.dbExists,
        walExists: f.walExists,
        brainExists: f.brainExists,
      }));
      sendJson(req, res, 200, {
        ok: true,
        app: APP_NAME,
        version: APP_VERSION,
        host: api.host,
        port: api.boundPort,
        pid: process.pid,
        uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
        flavors,
      });
      return;
    }

    if (rawPathname === '/api/conversations') {
      const flavorParam = searchParams.get('flavor') || undefined;
      const query = searchParams.get('query') || '';
      const includeSubagents = searchParams.get('includeSubagents') !== 'false';
      const limitParam = searchParams.get('limit');
      const limit = limitParam !== null ? parseNonNegInt(limitParam, 200) : 200;
      if (Number.isNaN(limit)) {
        sendError(req, res, 400, 'INVALID_LIMIT', 'limit 必須為非負整數');
        return;
      }

      try {
        const result = listConversations({
          geminiRoot: resolvedGeminiRoot,
          flavor: flavorParam,
          includeSubagents,
          query,
          limit,
        });
        sendJson(req, res, 200, result, { etagSupport: true });
      } catch (err) {
        const mapped = mapPathError(err);
        if (mapped) {
          sendError(req, res, mapped.status, mapped.code, mapped.message);
          return;
        }
        sendError(req, res, 500, 'DB_READ_ERROR', err?.message || '讀取對話列表失敗');
      }
      return;
    }

    if (rawPathname === '/api/search') {
      const q = searchParams.get('q') ?? '';
      const flavorParam = searchParams.get('flavor') || undefined;
      const includeSubagents = searchParams.get('includeSubagents') !== 'false';
      const limitParam = searchParams.get('limit');

      let limit = 50;
      if (limitParam !== null && limitParam !== '') {
        const parsedLimit = parseNonNegInt(limitParam, -1);
        if (Number.isNaN(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
          sendError(req, res, 400, 'INVALID_LIMIT', 'limit 必須為 1 至 200 之間的整數');
          return;
        }
        limit = parsedLimit;
      }

      try {
        const searchRes = searchConversationsFts(q, {
          geminiRoot: resolvedGeminiRoot,
          flavor: flavorParam,
          includeSubagents,
          limit,
        });
        sendJson(req, res, 200, {
          ok: true,
          query: q,
          usedFts: searchRes.usedFts,
          total: searchRes.results.length,
          results: searchRes.results,
        });
      } catch (err) {
        const mapped = mapPathError(err);
        if (mapped) {
          sendError(req, res, mapped.status, mapped.code, mapped.message);
          return;
        }
        sendError(req, res, 500, 'SEARCH_ERROR', err?.message || '全文檢索失敗');
      }
      return;
    }

    if (rawPathname === '/api/stats/tokens') {
      const flavorParam = searchParams.get('flavor') || undefined;
      const topNParam = searchParams.get('topN');

      let topN = 10;
      if (topNParam !== null && topNParam !== '') {
        const parsedTopN = parseNonNegInt(topNParam, -1);
        if (Number.isNaN(parsedTopN) || parsedTopN < 1 || parsedTopN > 100) {
          sendError(req, res, 400, 'INVALID_TOP_N', 'topN 必須為 1 至 100 之間的整數');
          return;
        }
        topN = parsedTopN;
      }

      try {
        const stats = computeGlobalTokenStats(
          {
            geminiRoot: resolvedGeminiRoot,
            flavor: flavorParam,
            topN,
          },
          tokenStatsFileCache,
        );
        sendJson(req, res, 200, stats);
      } catch (err) {
        const mapped = mapPathError(err);
        if (mapped) {
          sendError(req, res, mapped.status, mapped.code, mapped.message);
          return;
        }
        sendError(req, res, 500, 'STATS_ERROR', err?.message || '計算 Token 與 Cache 統計失敗');
      }
      return;
    }

    if (rawPathname === '/api/events') {
      const flavorParam = searchParams.get('flavor');
      const convIdParam = searchParams.get('conversationId');
      if (flavorParam && convIdParam) {
        try {
          const ctx = resolveConversationContext(convIdParam, flavorParam, resolvedGeminiRoot);
          if (ctx) {
            watcher.setWatchedConversation(ctx.flavor, ctx.conversationId);
          }
        } catch {
          // Ignore invalid optional watch hint on SSE connect.
        }
      }

      applySecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      res.write(
        `event: ready\ndata: ${JSON.stringify({
          ok: true,
          app: APP_NAME,
          timestamp: new Date().toISOString(),
        })}\n\n`,
      );

      sseClients.add(res);
      ensureWatcherStarted();

      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    const convPrefix = '/api/conversations/';
    if (rawPathname.startsWith(convPrefix)) {
      const rest = rawPathname.slice(convPrefix.length);
      const firstSlash = rest.indexOf('/');
      if (firstSlash === -1) {
        sendError(req, res, 404, 'NOT_FOUND', '找不到指定路由');
        return;
      }

      const rawId = rest.slice(0, firstSlash);
      const id = safeDecodeComponent(rawId);
      if (id === null) {
        sendError(req, res, 400, 'INVALID_CONVERSATION_ID', '無法解碼對話 ID');
        return;
      }

      const subPath = rest.slice(firstSlash + 1);
      const flavorParam = searchParams.get('flavor') || undefined;

      let ctx;
      try {
        ctx = resolveConversationContext(id, flavorParam, resolvedGeminiRoot);
      } catch (err) {
        const mapped = mapPathError(err);
        if (mapped) {
          sendError(req, res, mapped.status, mapped.code, mapped.message);
          return;
        }
        sendError(req, res, 500, 'RESOLVE_ERROR', err?.message || '解析對話路徑失敗');
        return;
      }

      if (!ctx) {
        sendError(req, res, 404, 'CONVERSATION_NOT_FOUND', `找不到對話: ${id}`);
        return;
      }

      if (subPath === 'artifacts' || subPath.startsWith('artifacts/')) {
        if (subPath === 'artifacts') {
          const artifacts = listConversationArtifacts(ctx.resolved.convDir);
          sendJson(req, res, 200, artifacts);
          return;
        }

        const rawRel = subPath.slice('artifacts/'.length);
        if (!rawRel) {
          const artifacts = listConversationArtifacts(ctx.resolved.convDir);
          sendJson(req, res, 200, artifacts);
          return;
        }

        const decodedRel = safeDecodeComponent(rawRel);
        if (decodedRel === null) {
          sendError(req, res, 400, 'INVALID_PATH', '無法解碼產物路徑');
          return;
        }

        let targetPath;
        try {
          targetPath = resolveArtifactPath(ctx.resolved.convDir, decodedRel);
        } catch (err) {
          const mapped = mapPathError(err);
          if (mapped) {
            sendError(req, res, mapped.status, mapped.code, mapped.message);
            return;
          }
          sendError(req, res, 403, 'PATH_TRAVERSAL', '拒絕存取非法路徑');
          return;
        }

        let stat;
        try {
          stat = fs.statSync(targetPath);
        } catch {
          sendError(req, res, 404, 'ARTIFACT_NOT_FOUND', '找不到指定產物檔案');
          return;
        }

        if (!stat.isFile()) {
          sendError(req, res, 404, 'ARTIFACT_NOT_FOUND', '目標不是可讀取檔案');
          return;
        }

        try {
          const realBase = fs.realpathSync.native(ctx.resolved.convDir);
          const realTarget = fs.realpathSync.native(targetPath);
          const normBase = process.platform === 'win32' ? realBase.toLowerCase() : realBase;
          const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
          const basePrefix = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;
          if (normTarget === normBase || !normTarget.startsWith(basePrefix)) {
            sendError(req, res, 403, 'PATH_TRAVERSAL', '拒絕透過符號連結存取對話目錄外檔案');
            return;
          }
        } catch {
          sendError(req, res, 404, 'ARTIFACT_NOT_FOUND', '無法解析產物真實路徑');
          return;
        }

        try {
          const data = fs.readFileSync(targetPath);
          const mime = resolveArtifactMime(targetPath);
          applySecurityHeaders(res);
          res.setHeader('Cache-Control', 'no-cache');
          res.writeHead(200, { 'Content-Type': mime });
          res.end(data);
        } catch (err) {
          sendError(req, res, 500, 'ARTIFACT_READ_ERROR', err?.message || '讀取產物失敗');
        }
        return;
      }

      if (subPath === 'overview') {
        try {
          watcher.setWatchedConversation(ctx.flavor, ctx.conversationId);
        } catch {
          // Ignore watch error.
        }

        const { state } = getCachedTranscript(
          ctx.flavor,
          ctx.conversationId,
          ctx.resolved.transcriptPath,
        );
        const metrics1c = computeMetrics1C(state.activeSteps);
        const messageRes = readMessages(ctx.resolved.convDir);
        const swarmRes = readSwarm(ctx.resolved.convDir);
        const gitAvailable = fs.existsSync(ctx.resolved.gitDir);

        let allConvs = [];
        try {
          allConvs = listConversations({ geminiRoot: resolvedGeminiRoot, limit: null }).conversations;
        } catch {
          allConvs = [];
        }

        const hierarchy = buildSubagentHierarchy({
          conversations: allConvs,
          rootId: ctx.conversationId,
          geminiRoot: resolvedGeminiRoot,
          flavor: ctx.flavor,
        });

        sendJson(req, res, 200, {
          summary: ctx.summary || buildFallbackSummary(ctx),
          hierarchy,
          metrics1c,
          activePhase: deriveActivePhase(state.activeSteps),
          rewindCount: state.rewindCount,
          messageSummary: {
            available: messageRes.available,
            unreadCount: messageRes.unreadCount,
            total: messageRes.messages.length,
          },
          swarmAvailable: swarmRes.available,
          gitAvailable,
        });
        return;
      }

      if (subPath === 'transcript') {
        const offsetParam = searchParams.get('offset');
        const limitParam = searchParams.get('limit');
        const offset = offsetParam !== null ? parseNonNegInt(offsetParam, 0) : 0;
        const limit = limitParam !== null ? parseNonNegInt(limitParam, null) : null;

        if (Number.isNaN(offset) || (limit !== null && Number.isNaN(limit))) {
          sendError(req, res, 400, 'INVALID_PAGINATION', 'offset 與 limit 必須為非負整數');
          return;
        }

        try {
          watcher.setWatchedConversation(ctx.flavor, ctx.conversationId);
        } catch {
          // Ignore watch error.
        }

        const { state } = getCachedTranscript(
          ctx.flavor,
          ctx.conversationId,
          ctx.resolved.transcriptPath,
        );
        const metrics1c = computeMetrics1C(state.activeSteps);
        const steps =
          limit !== null
            ? state.activeSteps.slice(offset, offset + limit)
            : state.activeSteps.slice(offset);
        const messages = readMessages(ctx.resolved.convDir);
        const swarm = readSwarm(ctx.resolved.convDir);
        const artifacts = listConversationArtifacts(ctx.resolved.convDir);

        sendJson(req, res, 200, {
          conversationId: ctx.conversationId,
          flavor: ctx.flavor,
          totalLines: state.lineCount,
          activeCount: state.activeSteps.length,
          offset,
          limit,
          rewindCount: state.rewindCount,
          metrics1c,
          activePhase: deriveActivePhase(state.activeSteps),
          steps,
          messages,
          swarm,
          artifacts,
        });
        return;
      }

      const fullMatch = /^steps\/([^/]+)\/full$/.exec(subPath);
      if (fullMatch) {
        const lineNumber = parseNonNegInt(fullMatch[1], -1);
        if (!Number.isInteger(lineNumber) || lineNumber < 0) {
          sendError(req, res, 400, 'INVALID_LINE_NUMBER', '行號必須為非負整數');
          return;
        }

        const stepIdxParam = searchParams.get('stepIndex');
        let expectedStepIndex;
        if (stepIdxParam !== null && stepIdxParam !== '') {
          expectedStepIndex = parseNonNegInt(stepIdxParam, -1);
          if (!Number.isInteger(expectedStepIndex) || expectedStepIndex < 0) {
            sendError(req, res, 400, 'INVALID_STEP_INDEX', 'stepIndex 必須為非負整數');
            return;
          }
        }

        const result = readFullStepByLine(
          ctx.resolved.transcriptFullPath,
          lineNumber,
          expectedStepIndex,
        );
        if (!result.ok) {
          if (result.error === 'INVALID_LINE_NUMBER') {
            sendError(req, res, 400, result.error, '無效的行號', result);
            return;
          }
          if (result.error === 'NOT_FOUND' || result.error === 'LINE_NOT_FOUND') {
            sendError(req, res, 404, result.error, '找不到完整軌跡檔案或指定行號', result);
            return;
          }
          if (result.error === 'STEP_INDEX_MISMATCH') {
            sendError(req, res, 409, result.error, 'step_index 與行號內容不一致', result);
            return;
          }
          sendError(req, res, 500, result.error || 'PARSE_ERROR', '解析完整軌跡失敗', result);
          return;
        }

        const stepOutput = readStepOutput(
          ctx.resolved.convDir,
          lineNumber,
          result.step?.step_index,
        );
        sendJson(req, res, 200, {
          lineNumber: result.lineNumber,
          step: result.step,
          stepOutput,
        });
        return;
      }

      const outputMatch = /^steps\/([^/]+)\/output$/.exec(subPath);
      if (outputMatch) {
        const lineNumber = parseNonNegInt(outputMatch[1], -1);
        if (!Number.isInteger(lineNumber) || lineNumber < 0) {
          sendError(req, res, 400, 'INVALID_LINE_NUMBER', '行號必須為非負整數');
          return;
        }
        const stepIdxParam = searchParams.get('stepIndex');
        const fallbackStepIndex =
          stepIdxParam !== null && stepIdxParam !== '' ? parseNonNegInt(stepIdxParam, -1) : undefined;
        const stepOutput = readStepOutput(
          ctx.resolved.convDir,
          lineNumber,
          Number.isInteger(fallbackStepIndex) && fallbackStepIndex >= 0 ? fallbackStepIndex : undefined,
        );
        sendJson(req, res, 200, {
          lineNumber,
          stepOutput,
        });
        return;
      }

      if (subPath === 'snapshots') {
        const commitHash = searchParams.get('commit');
        if (commitHash !== null && commitHash !== '') {
          try {
            const diff = await readSnapshotDiff(ctx.resolved.convDir, commitHash);
            sendJson(req, res, 200, diff);
          } catch (err) {
            if (err?.code === 'INVALID_COMMIT_HASH') {
              sendError(req, res, 400, 'INVALID_COMMIT_HASH', '無效的 Git Commit Hash 格式');
              return;
            }
            sendError(req, res, 500, 'GIT_DIFF_ERROR', err?.message || '讀取 Git Snapshot Diff 失敗');
          }
          return;
        }

        const limitParam = searchParams.get('limit');
        const limit = limitParam !== null ? parseNonNegInt(limitParam, 30) : 30;
        if (Number.isNaN(limit)) {
          sendError(req, res, 400, 'INVALID_LIMIT', 'limit 必須為非負整數');
          return;
        }

        try {
          const snaps = await listSnapshots(ctx.resolved.convDir, { limit });
          sendJson(req, res, 200, snaps);
        } catch (err) {
          sendError(req, res, 500, 'GIT_LOG_ERROR', err?.message || '讀取 Git 快照紀錄失敗');
        }
        return;
      }

      sendError(req, res, 404, 'NOT_FOUND', '找不到指定對話子路由');
      return;
    }

    if (serveStaticAsset(req, res, rawPathname)) {
      return;
    }

    sendError(req, res, 404, 'NOT_FOUND', `找不到路由: ${rawPathname}`);
  }

  const server = http.createServer((req, res) => {
    Promise.resolve(handleRequest(req, res)).catch((err) => {
      if (!res.headersSent) {
        sendError(req, res, 500, 'INTERNAL_ERROR', err?.message || '伺服器內部錯誤');
      } else {
        try {
          res.end();
        } catch {
          // Ignore write failure on closed socket.
        }
      }
    });
  });

  const api = {
    server,
    host,
    port,
    boundPort: port,
    shutdownToken: resolvedToken,
    async start() {
      assertBindAllowed(host, port);
      await new Promise((resolve, reject) => {
        const onError = (err) => {
          server.removeListener('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
      });
      const addr = server.address();
      if (addr && typeof addr === 'object' && typeof addr.port === 'number') {
        api.boundPort = addr.port;
        api.port = addr.port;
      }
      return api;
    },
    async close() {
      if (closed) return;
      closed = true;
      watcher.stop();
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // Ignore close error.
        }
      }
      sseClients.clear();
      if (server.listening) {
        await new Promise((resolve) => {
          server.close(() => resolve());
          if (typeof server.closeAllConnections === 'function') {
            server.closeAllConnections();
          }
        });
      }
    },
  };

  return api;
}

function parseCliArgs(argv) {
  let host = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  let geminiRoot;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--host' && i + 1 < argv.length) {
      host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else if (arg === '--port' && i + 1 < argv.length) {
      const raw = argv[++i];
      if (!/^\d+$/.test(raw)) {
        return { error: `無效的 --port 參數: ${raw}` };
      }
      port = Number.parseInt(raw, 10);
    } else if (arg.startsWith('--port=')) {
      const raw = arg.slice('--port='.length);
      if (!/^\d+$/.test(raw)) {
        return { error: `無效的 --port 參數: ${raw}` };
      }
      port = Number.parseInt(raw, 10);
    } else if (arg === '--gemini-root' && i + 1 < argv.length) {
      geminiRoot = argv[++i];
    } else if (arg.startsWith('--gemini-root=')) {
      geminiRoot = arg.slice('--gemini-root='.length);
    }
  }

  return { host, port, geminiRoot };
}

function isMainEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = path.resolve(fileURLToPath(import.meta.url));
    const entryPath = path.resolve(process.argv[1]);
    return process.platform === 'win32'
      ? selfPath.toLowerCase() === entryPath.toLowerCase()
      : selfPath === entryPath;
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(`[AGY監測] 啟動失敗: ${parsed.error}`);
    process.exit(2);
  }
  if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) {
    console.error(`[AGY監測] 啟動失敗: CLI --port 必須介於 1 與 65535 之間 (收到: ${parsed.port})`);
    process.exit(2);
  }
  try {
    assertBindAllowed(parsed.host, parsed.port);
  } catch (err) {
    console.error(`[AGY監測] 啟動拒絕: ${err.message}`);
    process.exit(err.exitCode || 2);
  }

  const agy = createAgyServer({
    host: parsed.host,
    port: parsed.port,
    geminiRoot: parsed.geminiRoot,
    shutdownToken: process.env.AGY_SHUTDOWN_TOKEN,
  });

  const handleShutdownSignal = () => {
    agy.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', handleShutdownSignal);
  process.on('SIGTERM', handleShutdownSignal);

  agy
    .start()
    .then(() => {
      console.log(`[AGY監測] 已啟動於 http://${agy.host}:${agy.boundPort}`);
    })
    .catch((err) => {
      console.error(`[AGY監測] 監聽失敗: ${err.message}`);
      process.exit(err.exitCode || 1);
    });
}
