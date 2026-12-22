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

const FTS_META_CHARS_RE = /["*^():{}\[\]+\-\\/,;~`!@#$%&=?<>|]+/g;
const FTS_OPERATORS_RE = /^(?:AND|OR|NOT|NEAR)$/;
const CANDIDATE_SNIPPET_COLS = ['title', 'user_body', 'agent_body', 'preview', 'workspace', 'project'];

function tokenizeSafeFtsQuery(rawQuery) {
  if (typeof rawQuery !== 'string') {
    return [];
  }
  const cleaned = rawQuery.replace(FTS_META_CHARS_RE, ' ').trim();
  if (!cleaned) {
    return [];
  }
  return cleaned
    .split(/\s+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 0 && !FTS_OPERATORS_RE.test(tok));
}

export function sanitizeFtsQuery(rawQuery) {
  return tokenizeSafeFtsQuery(rawQuery).join(' ');
}

export function buildFtsMatchQuery(rawQuery) {
  const tokens = tokenizeSafeFtsQuery(rawQuery);
  if (tokens.length === 0) {
    return '';
  }
  return tokens.map((tok) => `"${tok.replace(/"/g, '""')}"`).join(' AND ');
}

function getTableColumns(db, tableName) {
  return db.prepare(`PRAGMA table_info(${tableName})`).all();
}

function makeFallbackSnippet(text, tokens) {
  const source = String(text || '');
  if (!source) return '';
  const lower = source.toLowerCase();
  for (const tok of tokens) {
    const idx = lower.indexOf(tok.toLowerCase());
    if (idx !== -1) {
      const start = Math.max(0, idx - 32);
      const end = Math.min(source.length, idx + tok.length + 48);
      const prefix = start > 0 ? '...' : '';
      const suffix = end < source.length ? '...' : '';
      return (
        prefix +
        source.slice(start, idx) +
        '[[' +
        source.slice(idx, idx + tok.length) +
        ']]' +
        source.slice(idx + tok.length, end) +
        suffix
      );
    }
  }
  return source.slice(0, 96);
}

function findFallbackMatch(conv, tokens) {
  const candidates = [
    ['title', conv.title],
    ['preview', conv.preview],
    ['project', conv.project_id],
    ['workspace', (conv.workspace_uris || []).join(' ')],
    ['agent_name', conv.agent_name],
    ['conversation_id', conv.conversation_id],
  ];
  for (const [field, value] of candidates) {
    const text = String(value || '');
    const lower = text.toLowerCase();
    for (const tok of tokens) {
      if (lower.includes(tok.toLowerCase())) {
        return {
          matchedField: field,
          snippet: makeFallbackSnippet(text, tokens),
        };
      }
    }
  }
  return {
    matchedField: 'title',
    snippet: String(conv.title || conv.preview || '').slice(0, 96),
  };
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

const FTS_UNINDEXED_META_COLS = new Set([
  'conversation_id',
  'chunk_index',
  'chunk_first_step',
  'chunk_last_step',
  'last_modified_time',
  'step_count',
  'last_step_created_at',
  'archived',
  'user_step_byte_offsets',
  'agent_step_byte_offsets',
]);

function pickSnippetColumns(ftsCols) {
  const byName = new Map(ftsCols.map((col) => [col.name, col.cid]));
  const preferred = CANDIDATE_SNIPPET_COLS
    .filter((name) => byName.has(name))
    .map((name) => ({ name, cid: byName.get(name) }));
  if (preferred.length > 0) {
    return preferred;
  }
  return ftsCols
    .filter((col) => !FTS_UNINDEXED_META_COLS.has(col.name))
    .map((col) => ({ name: col.name, cid: col.cid }));
}

function extractBestSnippet(row, snippetCols) {
  for (const col of snippetCols) {
    const val = row[`snippet_${col.name}`];
    if (typeof val === 'string' && val.includes('[[') && val.includes(']]')) {
      return { matchedField: col.name, snippet: val };
    }
  }
  for (const col of snippetCols) {
    const val = row[`snippet_${col.name}`];
    if (typeof val === 'string' && val.trim()) {
      return { matchedField: col.name, snippet: val };
    }
  }
  return {
    matchedField: snippetCols[0]?.name || 'title',
    snippet: '',
  };
}

function fetchSummariesByIds(db, ids, flavor, parentMap) {
  const map = new Map();
  if (!ids.length) return map;
  const CHUNK = 400;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries WHERE conversation_id IN (${placeholders})`)
      .all(...slice);
    for (const row of rows) {
      const normalized = normalizeRow(row, flavor, parentMap);
      map.set(normalized.conversation_id, normalized);
    }
  }
  return map;
}

export function searchConversationsFts(
  query,
  { geminiRoot, flavor, includeSubagents = true, limit = 50 } = {},
) {
  if (flavor !== undefined && flavor !== null && flavor !== '') {
    assertSafeFlavor(flavor);
  }

  const flavors = discoverFlavors(geminiRoot);
  const tokens = tokenizeSafeFtsQuery(query);
  const ftsQuery = buildFtsMatchQuery(query);

  if (tokens.length === 0 || !ftsQuery) {
    return {
      flavors,
      conversations: [],
      results: [],
      usedFts: false,
    };
  }

  const targetFlavors = flavors.filter((f) => f.dbExists && (!flavor || f.flavor === flavor));
  const boundedLimit = Math.max(0, Number(limit) || 0);
  if (boundedLimit === 0) {
    return {
      flavors,
      conversations: [],
      results: [],
      usedFts: false,
    };
  }

  const matchedEntries = [];
  let usedFts = false;

  for (const f of targetFlavors) {
    const db = openReadOnlyDb(f.dbPath);
    try {
      const parentMap = readParentMap(db);
      let flavorHandledByFts = false;

      if (hasTable(db, 'conversations_fts')) {
        try {
          const ftsCols = getTableColumns(db, 'conversations_fts');
          const colNames = new Set(ftsCols.map((c) => c.name));
          const hasChunkIndex = colNames.has('chunk_index');
          const snippetCols = pickSnippetColumns(ftsCols);

          const selectParts = ['conversation_id'];
          if (hasChunkIndex) {
            selectParts.push('chunk_index');
          }
          selectParts.push('bm25(conversations_fts) AS rank');
          for (const sc of snippetCols) {
            selectParts.push(
              `snippet(conversations_fts, ${sc.cid}, '[[', ']]', '...', 16) AS snippet_${sc.name}`,
            );
          }

          const rawFtsLimit = Math.max(100, boundedLimit * 5);
          const ftsSql = `SELECT ${selectParts.join(', ')} FROM conversations_fts WHERE conversations_fts MATCH ? ORDER BY rank ASC LIMIT ?`;
          const ftsRows = db.prepare(ftsSql).all(ftsQuery, rawFtsLimit);

          const bestByConv = new Map();
          for (const row of ftsRows) {
            const convId = row.conversation_id ? String(row.conversation_id) : '';
            if (!convId) continue;
            const rank = Number.isFinite(Number(row.rank)) ? Number(row.rank) : 0;
            const chunkIndex = hasChunkIndex ? (Number(row.chunk_index) || 0) : 0;
            const existing = bestByConv.get(convId);
            if (!existing || rank < existing.rank || (rank === existing.rank && chunkIndex < existing.chunkIndex)) {
              const { matchedField, snippet } = extractBestSnippet(row, snippetCols);
              bestByConv.set(convId, {
                conversation_id: convId,
                chunkIndex,
                rank,
                matchedField,
                snippet,
              });
            }
          }

          if (bestByConv.size > 0) {
            const summaryById = fetchSummariesByIds(db, [...bestByConv.keys()], f.flavor, parentMap);
            for (const [convId, best] of bestByConv.entries()) {
              const summary = summaryById.get(convId) || {
                flavor: f.flavor,
                conversation_id: convId,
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
                parent_conversation_id: parentMap.get(convId) || '',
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
              };
              if (!includeSubagents && summary.parent_conversation_id !== '') {
                continue;
              }
              matchedEntries.push({
                summary,
                result: {
                  conversation_id: convId,
                  flavor: f.flavor,
                  title: summary.title,
                  last_modified_time: summary.last_modified_time,
                  step_count: summary.step_count,
                  parent_conversation_id: summary.parent_conversation_id,
                  matchedField: best.matchedField,
                  chunkIndex: best.chunkIndex,
                  snippet: best.snippet,
                  rank: best.rank,
                },
              });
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
        const lowerTokens = tokens.map((t) => t.toLowerCase());
        for (const row of rows) {
          const normalized = normalizeRow(row, f.flavor, parentMap);
          if (!includeSubagents && normalized.parent_conversation_id !== '') {
            continue;
          }
          const allMatch = lowerTokens.every((tok) => matchesSubstring(normalized, tok));
          if (allMatch) {
            const fb = findFallbackMatch(normalized, tokens);
            matchedEntries.push({
              summary: normalized,
              result: {
                conversation_id: normalized.conversation_id,
                flavor: f.flavor,
                title: normalized.title,
                last_modified_time: normalized.last_modified_time,
                step_count: normalized.step_count,
                parent_conversation_id: normalized.parent_conversation_id,
                matchedField: fb.matchedField,
                chunkIndex: 0,
                snippet: fb.snippet,
                rank: 0,
              },
            });
          }
        }
      }
    } finally {
      db.close();
    }
  }

  matchedEntries.sort((a, b) => {
    if (a.result.rank !== b.result.rank) {
      return a.result.rank - b.result.rank;
    }
    return sortByLastModifiedDesc(a.summary, b.summary);
  });

  const sliced = matchedEntries.slice(0, boundedLimit);

  return {
    flavors,
    conversations: sliced.map((item) => item.summary),
    results: sliced.map((item) => item.result),
    usedFts,
  };
}
