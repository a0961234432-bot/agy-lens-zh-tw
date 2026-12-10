import { DatabaseSync } from 'node:sqlite';
import {
  assertSafeConversationId,
  assertSafeFlavor,
  discoverFlavors,
} from './paths.mjs';

const SUMMARY_COLUMNS = [
  'conversation_id',
  'title',
  'preview',
  'step_count',
  'last_modified_time',
  'workspace_uris',
  'status',
  'source',
  'project_id',
  'agent_name',
  'parent_conversation_id',
  'nesting_depth',
  'battle_id',
  'winning_conversation_id',
  'not_fully_idle',
  'killed',
  'last_user_input_time',
  'last_user_input_step_index',
  'app_data_dir',
  'group_id',
].join(', ');

export function normalizeTimestamp(raw) {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || /^0001-01-01/.test(trimmed)) {
    return null;
  }
  const isoCandidate = trimmed
    .replace(/^(\d{4}-\d{2}-\d{2})\s+/, '$1T')
    .replace(/(\.\d{3})\d+/, '$1');
  const ms = Date.parse(isoCandidate);
  if (!Number.isFinite(ms)) {
    return null;
  }
  return new Date(ms).toISOString();
}

export function parseWorkspaceUris(raw) {
  if (Array.isArray(raw)) {
    return raw.filter((item) => typeof item === 'string');
  }
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function openReadOnlyDb(dbPath) {
  return new DatabaseSync(dbPath, { readOnly: true });
}

function hasTable(db, tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row && row.name === tableName);
}

function readParentMap(db) {
  const map = new Map();
  if (!hasTable(db, 'conversation_parents')) {
    return map;
  }
  const rows = db.prepare('SELECT conversation_id, parent_id FROM conversation_parents').all();
  for (const row of rows) {
    if (row.conversation_id && row.parent_id) {
      map.set(String(row.conversation_id), String(row.parent_id));
    }
  }
  return map;
}

function normalizeRow(row, flavor, parentMap) {
  const conversationId = String(row.conversation_id);
  const lastModifiedTime = normalizeTimestamp(row.last_modified_time);
  const lastModifiedTimeMs = lastModifiedTime ? Date.parse(lastModifiedTime) : null;
  const lastUserInputTime = normalizeTimestamp(row.last_user_input_time);

  const rawParent = typeof row.parent_conversation_id === 'string'
    ? row.parent_conversation_id.trim()
    : '';
  const parentConversationId = rawParent || parentMap?.get(conversationId) || '';

  const notFullyIdleInt = row.not_fully_idle ? 1 : 0;
  const killedInt = row.killed ? 1 : 0;

  return {
    flavor,
    conversation_id: conversationId,
    title: row.title ?? '',
    preview: row.preview ?? '',
    step_count: Number(row.step_count ?? 0),
    last_modified_time: lastModifiedTime,
    lastModifiedTimeMs,
    workspace_uris: parseWorkspaceUris(row.workspace_uris),
    status: row.status ?? '',
    source: row.source ?? '',
    project_id: row.project_id ?? '',
    agent_name: row.agent_name ?? '',
    parent_conversation_id: parentConversationId,
    nesting_depth: Number(row.nesting_depth ?? 0),
    battle_id: row.battle_id ?? '',
    winning_conversation_id: row.winning_conversation_id ?? '',
    not_fully_idle: Boolean(notFullyIdleInt),
    not_fully_idle_int: notFullyIdleInt,
    killed: Boolean(killedInt),
    killed_int: killedInt,
    last_user_input_time: lastUserInputTime,
    last_user_input_step_index: row.last_user_input_step_index ?? null,
    app_data_dir: row.app_data_dir ?? '',
    group_id: row.group_id ?? '',
  };
}

function sortByLastModifiedDesc(a, b) {
  if (a.lastModifiedTimeMs === null && b.lastModifiedTimeMs === null) {
    return a.conversation_id.localeCompare(b.conversation_id);
  }
  if (a.lastModifiedTimeMs === null) {
    return 1;
  }
  if (b.lastModifiedTimeMs === null) {
    return -1;
  }
  return b.lastModifiedTimeMs - a.lastModifiedTimeMs;
}

function matchesSubstring(conv, needle) {
  if (!needle) {
    return true;
  }
  const fields = [
    conv.title,
    conv.preview,
    conv.conversation_id,
    conv.agent_name,
    conv.project_id,
    ...(conv.workspace_uris || []),
  ];
  return fields.some((val) => typeof val === 'string' && val.toLowerCase().includes(needle));
}

function buildFtsMatchQuery(rawQuery) {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => `"${tok.replace(/"/g, '""')}"`);
  return tokens.join(' AND ');
}

export function listConversations({
  geminiRoot,
  flavor,
  includeSubagents = true,
  query = '',
  limit = 200,
} = {}) {
  if (flavor !== undefined && flavor !== null && flavor !== '') {
    assertSafeFlavor(flavor);
  }

  const flavors = discoverFlavors(geminiRoot);
  const targetFlavors = flavors.filter((f) => f.dbExists && (!flavor || f.flavor === flavor));
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const allConversations = [];

  for (const f of targetFlavors) {
    const db = openReadOnlyDb(f.dbPath);
    try {
      const parentMap = readParentMap(db);
      const rows = db
        .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries`)
        .all();
      for (const row of rows) {
        const normalized = normalizeRow(row, f.flavor, parentMap);
        if (!includeSubagents && normalized.parent_conversation_id !== '') {
          continue;
        }
        if (needle && !matchesSubstring(normalized, needle)) {
          continue;
        }
        allConversations.push(normalized);
      }
    } finally {
      db.close();
    }
  }

  allConversations.sort(sortByLastModifiedDesc);

  const boundedLimit =
    limit === undefined || limit === null
      ? allConversations.length
      : Math.max(0, Number(limit) || 0);

  return {
    flavors,
    conversations: allConversations.slice(0, boundedLimit),
  };
}

export function getConversationSummary(conversationId, { geminiRoot, flavor } = {}) {
  const safeId = assertSafeConversationId(conversationId);
  if (flavor !== undefined && flavor !== null && flavor !== '') {
    assertSafeFlavor(flavor);
  }

  const flavors = discoverFlavors(geminiRoot);
  const targetFlavors = flavors.filter((f) => f.dbExists && (!flavor || f.flavor === flavor));

  for (const f of targetFlavors) {
    const db = openReadOnlyDb(f.dbPath);
    try {
      const row = db
        .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries WHERE conversation_id = ? LIMIT 1`)
        .get(safeId);
      if (row) {
        let parentMap = null;
        const rawParent = typeof row.parent_conversation_id === 'string'
          ? row.parent_conversation_id.trim()
          : '';
        if (!rawParent && hasTable(db, 'conversation_parents')) {
          const pRow = db
            .prepare('SELECT conversation_id, parent_id FROM conversation_parents WHERE conversation_id = ? LIMIT 1')
            .get(safeId);
          if (pRow && pRow.parent_id) {
            parentMap = new Map([[String(pRow.conversation_id), String(pRow.parent_id)]]);
          }
        }
        return normalizeRow(row, f.flavor, parentMap);
      }
    } finally {
      db.close();
    }
  }

  return null;
}

export function searchConversationsFts(query, { geminiRoot, flavor, limit = 50 } = {}) {
  if (flavor !== undefined && flavor !== null && flavor !== '') {
    assertSafeFlavor(flavor);
  }

  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (!trimmed) {
    const listed = listConversations({ geminiRoot, flavor, limit });
    return {
      flavors: listed.flavors,
      conversations: listed.conversations,
      usedFts: false,
    };
  }

  const flavors = discoverFlavors(geminiRoot);
  const targetFlavors = flavors.filter((f) => f.dbExists && (!flavor || f.flavor === flavor));
  const needle = trimmed.toLowerCase();
  const ftsQuery = buildFtsMatchQuery(trimmed);
  const matched = [];
  let usedFts = false;

  for (const f of targetFlavors) {
    const db = openReadOnlyDb(f.dbPath);
    try {
      const parentMap = readParentMap(db);
      let flavorHandledByFts = false;

      if (hasTable(db, 'conversations_fts') && ftsQuery) {
        try {
          const ftsRows = db
            .prepare(
              'SELECT DISTINCT conversation_id FROM conversations_fts WHERE conversations_fts MATCH ? LIMIT ?',
            )
            .all(ftsQuery, Math.max(1, Number(limit) || 50));
          const ids = ftsRows.map((r) => String(r.conversation_id)).filter(Boolean);
          if (ids.length > 0) {
            const placeholders = ids.map(() => '?').join(', ');
            const summaryRows = db
              .prepare(
                `SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries WHERE conversation_id IN (${placeholders})`,
              )
              .all(...ids);
            for (const row of summaryRows) {
              matched.push(normalizeRow(row, f.flavor, parentMap));
            }
          }
          usedFts = true;
          flavorHandledByFts = true;
        } catch {
          flavorHandledByFts = false;
        }
      }

      if (!flavorHandledByFts) {
        const rows = db
          .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries`)
          .all();
        for (const row of rows) {
          const normalized = normalizeRow(row, f.flavor, parentMap);
          if (matchesSubstring(normalized, needle)) {
            matched.push(normalized);
          }
        }
      }
    } finally {
      db.close();
    }
  }

  matched.sort(sortByLastModifiedDesc);
  const boundedLimit = Math.max(0, Number(limit) || 0);

  return {
    flavors,
    conversations: matched.slice(0, boundedLimit),
    usedFts,
  };
}
