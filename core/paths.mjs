import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FORBIDDEN_FLAVORS = Object.freeze(
  new Set([
    'config',
    'backups',
    'cache',
    'antigravity-browser-profile',
    'history',
    'sandbox',
  ]),
);

export const SUPPORTED_FLAVORS = Object.freeze([
  'antigravity',
  'antigravity-cli',
  'antigravity-ide',
  'jetski',
]);

export const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const IS_WIN = process.platform === 'win32';

function makeError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

function isStrictlyInside(targetPath, baseDir) {
  const normBase = normalizeForCompare(baseDir);
  const normTarget = normalizeForCompare(targetPath);
  if (normTarget === normBase) {
    return false;
  }
  const baseWithSep = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;
  return normTarget.startsWith(baseWithSep);
}

function isDirSync(targetPath) {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function isFileSync(targetPath) {
  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

export function getGeminiRoot(overrideRoot) {
  if (overrideRoot !== undefined && overrideRoot !== null && String(overrideRoot).trim() !== '') {
    return path.resolve(String(overrideRoot));
  }
  return path.join(os.homedir(), '.gemini');
}

export function assertSafeFlavor(flavor) {
  const raw = typeof flavor === 'string' ? flavor : String(flavor ?? '');
  const lowered = raw.toLowerCase();
  if (FORBIDDEN_FLAVORS.has(lowered)) {
    throw makeError(`Forbidden Antigravity flavor directory: ${raw}`, 'FORBIDDEN_FLAVOR');
  }
  if (typeof flavor !== 'string' || !SUPPORTED_FLAVORS.includes(flavor)) {
    throw makeError(`Unsupported Antigravity flavor: ${raw}`, 'INVALID_FLAVOR');
  }
  return flavor;
}

export function assertSafeConversationId(id) {
  const raw = typeof id === 'string' ? id : String(id ?? '');
  if (!SAFE_ID_RE.test(raw) || raw.includes('..')) {
    throw makeError(`Invalid conversation ID: ${raw}`, 'INVALID_CONVERSATION_ID');
  }
  return raw;
}

export function discoverFlavors(geminiRoot) {
  const root = getGeminiRoot(geminiRoot);
  return SUPPORTED_FLAVORS.map((flavor) => {
    const rootDir = path.join(root, flavor);
    const dbPath = path.join(rootDir, 'conversation_summaries.db');
    const walPath = path.join(rootDir, 'conversation_summaries.db-wal');
    const brainDir = path.join(rootDir, 'brain');
    return {
      flavor,
      rootDir,
      dbPath,
      walPath,
      brainDir,
      dirExists: isDirSync(rootDir),
      dbExists: isFileSync(dbPath),
      walExists: isFileSync(walPath),
      brainExists: isDirSync(brainDir),
    };
  });
}

export function resolveConversationDir(flavor, conversationId, geminiRoot) {
  const safeFlavor = assertSafeFlavor(flavor);
  const safeId = assertSafeConversationId(conversationId);
  const root = getGeminiRoot(geminiRoot);
  const brainDir = path.resolve(root, safeFlavor, 'brain');
  const convDir = path.resolve(brainDir, safeId);

  if (!isStrictlyInside(convDir, brainDir)) {
    throw makeError(`Conversation path escapes brain root: ${safeId}`, 'PATH_TRAVERSAL');
  }

  const sysDir = path.join(convDir, '.system_generated');
  return {
    flavor: safeFlavor,
    conversationId: safeId,
    convDir,
    sysDir,
    transcriptPath: path.join(sysDir, 'logs', 'transcript.jsonl'),
    transcriptFullPath: path.join(sysDir, 'logs', 'transcript_full.jsonl'),
    subagentsDir: path.join(sysDir, 'subagents'),
    messagesDir: path.join(sysDir, 'messages'),
    swarmDir: path.join(sysDir, 'swarm'),
    stepsDir: path.join(sysDir, 'steps'),
    gitDir: path.join(convDir, '.git'),
  };
}

export function resolveArtifactPath(convDir, relPath) {
  if (typeof convDir !== 'string' || !convDir.trim()) {
    throw makeError('Conversation directory is required', 'PATH_TRAVERSAL');
  }
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw makeError('Artifact relative path is required', 'PATH_TRAVERSAL');
  }
  if (relPath.includes('\0')) {
    throw makeError('Artifact path contains NUL byte', 'PATH_TRAVERSAL');
  }
  if (relPath.includes(':')) {
    throw makeError('Artifact path contains forbidden colon / ADS / drive separator', 'PATH_TRAVERSAL');
  }
  if (path.isAbsolute(relPath) || relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw makeError('Artifact path must be relative', 'PATH_TRAVERSAL');
  }

  const segments = relPath.split(/[\\/]+/);
  for (const seg of segments) {
    if (seg === '..') {
      throw makeError('Artifact path contains parent traversal segment', 'PATH_TRAVERSAL');
    }
  }

  const baseDir = path.resolve(convDir);
  const resolved = path.resolve(baseDir, relPath);
  if (!isStrictlyInside(resolved, baseDir)) {
    throw makeError(`Artifact path escapes conversation directory: ${relPath}`, 'PATH_TRAVERSAL');
  }

  return resolved;
}
