import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  buildFtsMatchQuery,
  sanitizeFtsQuery,
  searchConversationsFts,
} from '../core/db.mjs';
import {
  MAX_TOKEN_STATS_CACHE,
  computeGlobalTokenStats,
} from '../core/token-stats.mjs';
import { CSP_HEADER, createAgyServer } from '../server/app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function httpGet(urlStr) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          bodyText: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

function createSummaryTables(db) {
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT,
      preview TEXT,
      step_count INTEGER,
      last_modified_time TEXT,
      workspace_uris TEXT,
      status TEXT,
      source TEXT,
      project_id TEXT,
      agent_name TEXT,
      parent_conversation_id TEXT,
      nesting_depth INTEGER,
      battle_id TEXT,
      winning_conversation_id TEXT,
      not_fully_idle INTEGER,
      killed INTEGER,
      last_user_input_time TEXT,
      last_user_input_step_index INTEGER,
      app_data_dir TEXT,
      group_id TEXT,
      raw_summary BLOB
    );
    CREATE TABLE conversation_parents (
      conversation_id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL
    ) WITHOUT ROWID;
  `);
}

function insertSummaryRow(db, row) {
  db.prepare(`
    INSERT INTO conversation_summaries (
      conversation_id, title, preview, step_count, last_modified_time,
      workspace_uris, status, source, project_id, agent_name,
      parent_conversation_id, nesting_depth, battle_id, winning_conversation_id,
      not_fully_idle, killed, last_user_input_time, last_user_input_step_index,
      app_data_dir, group_id, raw_summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.conversation_id,
    row.title ?? '',
    row.preview ?? '',
    row.step_count ?? 0,
    row.last_modified_time ?? '2026-12-16 12:00:00+00:00',
    row.workspace_uris ?? '[]',
    row.status ?? 'CASCADE_RUN_STATUS_IDLE',
    row.source ?? '',
    row.project_id ?? 'proj-1',
    row.agent_name ?? '',
    row.parent_conversation_id ?? '',
    row.nesting_depth ?? 0,
    '',
    '',
    0,
    0,
    '0001-01-01 00:00:00+00:00',
    0,
    '',
    '',
    Buffer.from([0x01]),
  );
}

function build15ColFtsFixture() {
  const geminiRoot = makeTempDir('agy-phase12-');
  const agyDir = path.join(geminiRoot, 'antigravity');
  const cliDir = path.join(geminiRoot, 'antigravity-cli');
  fs.mkdirSync(path.join(agyDir, 'brain'), { recursive: true });
  fs.mkdirSync(path.join(cliDir, 'brain'), { recursive: true });

  // 1. 15-column AGY 2.0 FTS5 database in antigravity
  const agyDbPath = path.join(agyDir, 'conversation_summaries.db');
  const db = new DatabaseSync(agyDbPath);
  try {
    createSummaryTables(db);
    db.exec(`
      CREATE VIRTUAL TABLE conversations_fts USING fts5(
        conversation_id UNINDEXED,
        chunk_index UNINDEXED,
        chunk_first_step UNINDEXED,
        chunk_last_step UNINDEXED,
        last_modified_time UNINDEXED,
        step_count UNINDEXED,
        last_step_created_at UNINDEXED,
        archived UNINDEXED,
        user_step_byte_offsets UNINDEXED,
        agent_step_byte_offsets UNINDEXED,
        title,
        workspace,
        project,
        user_body,
        agent_body,
        tokenize = 'unicode61 remove_diacritics 2',
        prefix = '1 2 3'
      );
    `);

    insertSummaryRow(db, {
      conversation_id: 'conv-alpha',
      title: 'Web Phase 1.2 全文檢索設計',
      preview: '實作 FTS5 與 Token 統計',
      step_count: 14,
      last_modified_time: '2026-12-16 15:00:00+00:00',
    });
    insertSummaryRow(db, {
      conversation_id: 'conv-beta',
      title: '系統效能優化',
      preview: '檢查快取命中率',
      step_count: 8,
      last_modified_time: '2026-12-16 14:00:00+00:00',
    });
    insertSummaryRow(db, {
      conversation_id: 'conv-sub-1',
      title: '子代理掃描任務',
      preview: 'subagent scanner',
      step_count: 4,
      parent_conversation_id: 'conv-alpha',
      last_modified_time: '2026-12-16 14:30:00+00:00',
    });

    const insertFts = db.prepare(`
      INSERT INTO conversations_fts (
        conversation_id, chunk_index, chunk_first_step, chunk_last_step,
        last_modified_time, step_count, last_step_created_at, archived,
        user_step_byte_offsets, agent_step_byte_offsets,
        title, workspace, project, user_body, agent_body
      ) VALUES (?, ?, 0, 10, '2026-12-16T15:00:00Z', 10, '2026-12-16T15:00:00Z', 0, '[]', '[]', ?, ?, ?, ?, ?)
    `);

    insertFts.run(
      'conv-alpha',
      0,
      'Web Phase 1.2 全文檢索設計',
      'a:/Gemini antigravity/agy-lens-zh-tw',
      'agy-lens-zh-tw',
      '請幫我實作 SQLite FTS5 全文檢索與 輸入消毒',
      '已完成 sanitizeFtsQuery 與 snippet 高亮輸出',
    );
    insertFts.run(
      'conv-alpha',
      1,
      'Web Phase 1.2 全文檢索設計',
      'a:/Gemini antigravity/agy-lens-zh-tw',
      'agy-lens-zh-tw',
      '另外加上 Token 統計總覽分頁',
      '已建立 computeGlobalTokenStats 與快取機制',
    );
    insertFts.run(
      'conv-beta',
      0,
      '系統效能優化',
      'a:/Gemini antigravity/agy-ops-kit',
      'agy-ops-kit',
      '請檢查 Prompt Cache 命中率',
      '整體命中率達九成，零外連且唯讀',
    );
    insertFts.run(
      'conv-sub-1',
      0,
      '子代理掃描任務',
      'a:/Gemini antigravity/agy-lens-zh-tw',
      'agy-lens-zh-tw',
      '子代理搜尋關鍵字 sanitizeFtsQuery',
      '回報子任務驗證結果',
    );
  } finally {
    db.close();
  }

  // 2. Fallback DB without conversations_fts in antigravity-cli
  const cliDbPath = path.join(cliDir, 'conversation_summaries.db');
  const cliDb = new DatabaseSync(cliDbPath);
  try {
    createSummaryTables(cliDb);
    insertSummaryRow(cliDb, {
      conversation_id: 'cli-stats-1',
      title: 'CLI 測試紀錄',
      preview: 'fallback keyword match check',
      step_count: 3,
      last_modified_time: '2026-12-16 11:00:00+00:00',
    });
  } finally {
    cliDb.close();
  }

  // 3. Transcripts across gemini, claude, openai + rewind folding
  function writeTranscript(flavorName, convId, steps) {
    const logsDir = path.join(geminiRoot, flavorName, 'brain', convId, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const tp = path.join(logsDir, 'transcript.jsonl');
    fs.writeFileSync(tp, steps.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');
    return tp;
  }

  // conv-alpha: rewind at step_index 1! Superseded step has 99999 tokens that MUST be excluded.
  const alphaPath = writeTranscript('antigravity', 'conv-alpha', [
    { step_index: 0, type: 'USER_INPUT', content: 'start', created_at: '2026-12-16T15:00:00Z' },
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-hydrogen-tiered-high',
      input_tokens: 99999,
      cache_read_tokens: 99999,
      output_tokens: 99999,
      created_at: '2026-12-16T15:00:05Z',
    },
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-hydrogen-tiered-high',
      input_tokens: 1000,
      cache_read_tokens: 9000,
      output_tokens: 500,
      created_at: '2026-12-16T15:00:10Z',
    },
    {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      model: 'claude-sonnet-5-5',
      input_tokens: 2000,
      cache_read_tokens: 6000,
      output_tokens: 1000,
      created_at: '2026-12-16T15:00:20Z',
    },
  ]);

  // conv-beta: openai model
  writeTranscript('antigravity', 'conv-beta', [
    { step_index: 0, type: 'USER_INPUT', content: 'check', created_at: '2026-12-16T14:00:00Z' },
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      model: 'gpt-5-codex',
      input_tokens: 500,
      cache_read_tokens: 1500,
      output_tokens: 250,
      created_at: '2026-12-16T14:00:10Z',
    },
  ]);

  // cli-stats-1: gemini model in antigravity-cli
  writeTranscript('antigravity-cli', 'cli-stats-1', [
    {
      step_index: 0,
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon-high',
      input_tokens: 300,
      cache_read_tokens: 700,
      output_tokens: 100,
      created_at: '2026-12-16T11:00:00Z',
    },
  ]);

  return { geminiRoot, alphaPath };
}

after(async () => {
  for (const srv of activeServers) {
    try {
      await srv.close();
    } catch {
      // ignore
    }
  }
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 1.2 FTS5 query sanitization, dynamic schema search, and /api/search', () => {
  it('neutralizes FTS5 syntax metacharacters and standalone operators safely', () => {
    assert.equal(sanitizeFtsQuery(''), '');
    assert.equal(sanitizeFtsQuery('   *** () "" : ^ + - / \\ [] {}  '), '');
    assert.equal(buildFtsMatchQuery('***'), '');
    assert.equal(buildFtsMatchQuery('OR AND NOT NEAR'), '');
    assert.equal(sanitizeFtsQuery('a:b (c)'), 'a b c');
    assert.equal(buildFtsMatchQuery('a:b (c)'), '"a" AND "b" AND "c"');
    assert.equal(buildFtsMatchQuery('全文檢索 FTS5'), '"全文檢索" AND "FTS5"');
  });

  it('supports 15-col AGY 2.0 FTS5 schema with snippet highlights, deduplication, and subagent filter', () => {
    const { geminiRoot } = build15ColFtsFixture();

    const res = searchConversationsFts('sanitizeFtsQuery', { geminiRoot });
    assert.equal(res.usedFts, true);
    assert.equal(res.results.length, 2);

    const ids = res.results.map((r) => r.conversation_id).sort();
    assert.deepEqual(ids, ['conv-alpha', 'conv-sub-1']);

    const alpha = res.results.find((r) => r.conversation_id === 'conv-alpha');
    assert.equal(alpha.matchedField, 'agent_body');
    assert.equal(alpha.snippet.includes('[[sanitizeFtsQuery]]'), true);
    assert.equal(typeof alpha.rank, 'number');
    assert.equal(alpha.chunkIndex, 0);

    // includeSubagents: false filters out conv-sub-1
    const noSub = searchConversationsFts('sanitizeFtsQuery', {
      geminiRoot,
      includeSubagents: false,
    });
    assert.equal(noSub.results.length, 1);
    assert.equal(noSub.results[0].conversation_id, 'conv-alpha');

    // Matches workspace / user_body / agent_body across chunks
    const tokHit = searchConversationsFts('computeGlobalTokenStats', { geminiRoot });
    assert.equal(tokHit.usedFts, true);
    assert.equal(tokHit.results.length, 1);
    assert.equal(tokHit.results[0].conversation_id, 'conv-alpha');
    assert.equal(tokHit.results[0].chunkIndex, 1);
    assert.equal(tokHit.results[0].matchedField, 'agent_body');
    assert.equal(tokHit.results[0].snippet.includes('[[computeGlobalTokenStats]]'), true);
  });

  it('serves GET /api/search with highlights, injection safety, and parameter validation', async () => {
    const { geminiRoot } = build15ColFtsFixture();
    const agy = createAgyServer({ port: 0, geminiRoot });
    activeServers.push(agy);
    await agy.start();
    const baseUrl = `http://127.0.0.1:${agy.boundPort}`;

    // 1. Valid FTS5 match on user_body
    const okRes = await httpGet(`${baseUrl}/api/search?q=${encodeURIComponent('輸入消毒')}`);
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.headers['content-security-policy'], CSP_HEADER);
    const okData = JSON.parse(okRes.bodyText);
    assert.equal(okData.ok, true);
    assert.equal(okData.usedFts, true);
    assert.equal(okData.total, 1);
    assert.equal(okData.results[0].conversation_id, 'conv-alpha');
    assert.equal(okData.results[0].matchedField, 'user_body');
    assert.equal(okData.results[0].snippet.includes('[['), true);

    // 2. Fallback flavor without conversations_fts
    const fbRes = await httpGet(
      `${baseUrl}/api/search?q=fallback&flavor=antigravity-cli`,
    );
    assert.equal(fbRes.statusCode, 200);
    const fbData = JSON.parse(fbRes.bodyText);
    assert.equal(fbData.ok, true);
    assert.equal(fbData.usedFts, false);
    assert.equal(fbData.total, 1);
    assert.equal(fbData.results[0].conversation_id, 'cli-stats-1');
    assert.equal(fbData.results[0].snippet.includes('[[fallback]]'), true);

    // 3. FTS5 syntax injection strings must never crash with 500
    for (const badQ of ['', '***', '()', 'a:b (c)', 'OR AND NOT', '"unclosed', 'title:foo^2']) {
      const injRes = await httpGet(`${baseUrl}/api/search?q=${encodeURIComponent(badQ)}`);
      assert.equal(injRes.statusCode, 200, `Expected 200 for query ${JSON.stringify(badQ)}`);
      const injData = JSON.parse(injRes.bodyText);
      assert.equal(injData.ok, true);
      assert.ok(Array.isArray(injData.results));
    }

    // 4. Invalid flavor & limit validation
    const badFlavor = await httpGet(`${baseUrl}/api/search?q=test&flavor=config`);
    assert.equal(badFlavor.statusCode, 403);
    const unknownFlavor = await httpGet(`${baseUrl}/api/search?q=test&flavor=nope`);
    assert.equal(unknownFlavor.statusCode, 400);

    for (const badLimit of ['0', '-5', '201', 'abc']) {
      const limRes = await httpGet(`${baseUrl}/api/search?q=test&limit=${badLimit}`);
      assert.equal(limRes.statusCode, 400);
      assert.equal(JSON.parse(limRes.bodyText).error, 'INVALID_LIMIT');
    }
  });
});

describe('Phase 1.2 cross-conversation token stats, cache invalidation, and /api/stats/tokens', () => {
  it('aggregates across gemini/claude/openai with rewind folding and (ino, size, mtimeMs) cache', () => {
    const { geminiRoot, alphaPath } = build15ColFtsFixture();
    const fileCache = new Map();

    // First call: 3 transcripts -> 3 misses, 0 hits
    const s1 = computeGlobalTokenStats({ geminiRoot, topN: 10 }, fileCache);
    assert.equal(s1.ok, true);
    assert.equal(s1.cacheHits, 0);
    assert.equal(s1.cacheMisses, 3);
    assert.equal(s1.totals.conversations, 4);
    assert.equal(s1.totals.transcripts, 3);
    // Active planner steps: alpha=2 (rewound step excluded!), beta=1, cli=1 => 4
    assert.equal(s1.totals.plannerSteps, 4);
    // Uncached: 1000+2000+500+300 = 3800; CacheRead: 9000+6000+1500+700 = 17200; Output: 500+1000+250+100 = 1850
    assert.equal(s1.totals.uncachedInputTokens, 3800);
    assert.equal(s1.totals.cacheReadTokens, 17200);
    assert.equal(s1.totals.outputTokens, 1850);
    assert.equal(s1.totals.promptTokens, 21000);
    assert.equal(s1.totals.totalTokens, 22850);
    assert.ok(Math.abs(s1.totals.overallCacheHitRatio - 17200 / 21000) < 1e-9);

    assert.equal(s1.byFamily.gemini.conversations, 2);
    assert.equal(s1.byFamily.gemini.steps, 2);
    assert.equal(s1.byFamily.gemini.totalTokens, 11600);
    assert.equal(s1.byFamily.claude.conversations, 1);
    assert.equal(s1.byFamily.claude.steps, 1);
    assert.equal(s1.byFamily.claude.totalTokens, 9000);
    assert.equal(s1.byFamily.openai.conversations, 1);
    assert.equal(s1.byFamily.openai.steps, 1);
    assert.equal(s1.byFamily.openai.totalTokens, 2250);

    assert.equal(s1.topConversations[0].conversation_id, 'conv-alpha');
    assert.equal(s1.topConversations[0].totalTokens, 19500);

    // Second call unchanged: 3 hits, 0 misses
    const s2 = computeGlobalTokenStats({ geminiRoot, topN: 10 }, fileCache);
    assert.equal(s2.cacheHits, 3);
    assert.equal(s2.cacheMisses, 0);
    assert.deepEqual(s2.totals, s1.totals);

    // Append new step to alpha -> invalidates only alpha (2 hits, 1 miss)
    fs.appendFileSync(
      alphaPath,
      JSON.stringify({
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        model: 'claude-sonnet-5-5',
        input_tokens: 100,
        cache_read_tokens: 900,
        output_tokens: 50,
        created_at: '2026-12-16T15:01:00Z',
      }) + '\n',
      'utf8',
    );
    const s3 = computeGlobalTokenStats({ geminiRoot, topN: 10 }, fileCache);
    assert.equal(s3.cacheHits, 2);
    assert.equal(s3.cacheMisses, 1);
    assert.equal(s3.totals.plannerSteps, 5);
    assert.equal(s3.totals.totalTokens, 22850 + 1050);
    assert.equal(s3.byFamily.claude.steps, 2);

    // Delete cli-stats-1 transcript -> pruned from fileCache
    const cliTranscript = path.join(
      geminiRoot,
      'antigravity-cli',
      'brain',
      'cli-stats-1',
      '.system_generated',
      'logs',
      'transcript.jsonl',
    );
    fs.unlinkSync(cliTranscript);
    const s4 = computeGlobalTokenStats({ geminiRoot, topN: 10 }, fileCache);
    assert.equal(s4.totals.transcripts, 2);
    assert.equal(fileCache.has(path.resolve(cliTranscript)), false);
  });

  it('caps fileCache at MAX_TOKEN_STATS_CACHE (4096)', () => {
    assert.equal(MAX_TOKEN_STATS_CACHE, 4096);
    const { geminiRoot } = build15ColFtsFixture();
    const fileCache = new Map();
    for (let i = 0; i < MAX_TOKEN_STATS_CACHE; i++) {
      fileCache.set(`synthetic-dummy-${i}`, {
        ino: i,
        size: 10,
        mtimeMs: 1000,
        flavor: 'jetski',
        geminiRoot: '/other-root',
        summary: {
          steps: 0,
          uncachedInputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          models: [],
          families: [],
          primaryModel: '',
        },
      });
    }
    assert.equal(fileCache.size, MAX_TOKEN_STATS_CACHE);
    computeGlobalTokenStats({ geminiRoot, topN: 5 }, fileCache);
    assert.ok(fileCache.size <= MAX_TOKEN_STATS_CACHE);
  });

  it('serves GET /api/stats/tokens with cache reuse and strict topN / flavor validation', async () => {
    const { geminiRoot } = build15ColFtsFixture();
    const agy = createAgyServer({ port: 0, geminiRoot });
    activeServers.push(agy);
    await agy.start();
    const baseUrl = `http://127.0.0.1:${agy.boundPort}`;

    const r1 = await httpGet(`${baseUrl}/api/stats/tokens?topN=2`);
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.headers['content-security-policy'], CSP_HEADER);
    const d1 = JSON.parse(r1.bodyText);
    assert.equal(d1.ok, true);
    assert.equal(d1.cacheHits, 0);
    assert.equal(d1.cacheMisses, 3);
    assert.equal(d1.topConversations.length, 2);
    assert.equal(d1.topConversations[0].conversation_id, 'conv-alpha');

    const r2 = await httpGet(`${baseUrl}/api/stats/tokens?topN=100`);
    assert.equal(r2.statusCode, 200);
    const d2 = JSON.parse(r2.bodyText);
    assert.equal(d2.cacheHits, 3);
    assert.equal(d2.cacheMisses, 0);
    assert.equal(d2.topConversations.length, 3);

    // Invalid topN values -> 400 INVALID_TOP_N
    for (const badTopN of ['0', '-1', '101', 'abc', '1.5']) {
      const errRes = await httpGet(`${baseUrl}/api/stats/tokens?topN=${badTopN}`);
      assert.equal(errRes.statusCode, 400, `Expected 400 for topN=${badTopN}`);
      assert.equal(JSON.parse(errRes.bodyText).error, 'INVALID_TOP_N');
    }

    // Flavor validation
    const forbidden = await httpGet(`${baseUrl}/api/stats/tokens?flavor=config`);
    assert.equal(forbidden.statusCode, 403);
    const invalid = await httpGet(`${baseUrl}/api/stats/tokens?flavor=unknown`);
    assert.equal(invalid.statusCode, 400);
  });
});

describe('Phase 1.2 Web UI DOM & script contract (Traditional Chinese, zero innerHTML, zero external URLs)', () => {
  it('exposes search & token stats UI hooks cleanly without unsafe DOM APIs or polling', () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'web', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(REPO_ROOT, 'web', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(REPO_ROOT, 'web', 'styles.css'), 'utf8');

    assert.equal(html.includes('data-tab="search"'), true);
    assert.equal(html.includes('data-tab="stats"'), true);
    assert.equal(html.includes('id="tab-search"'), true);
    assert.equal(html.includes('id="tab-stats"'), true);
    assert.equal(html.includes('id="fts-search-input"'), true);
    assert.equal(html.includes('id="fts-results-list"'), true);
    assert.equal(html.includes('id="btn-refresh-stats"'), true);
    assert.equal(html.includes('id="stats-view"'), true);
    assert.equal(html.includes('全文檢索'), true);
    assert.equal(html.includes('用量統計'), true);
    assert.equal(html.includes('重新整理統計'), true);
    assert.equal(/https?:\/\//i.test(html), false);

    assert.equal(js.includes('/api/search?'), true);
    assert.equal(js.includes('/api/stats/tokens?'), true);
    assert.equal(js.includes('createTextNode'), true);
    assert.equal(js.includes('fts-hit'), true);
    assert.equal(/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write/.test(js), false);
    assert.equal(/https?:\/\//i.test(js), false);
    // Ensure only the existing 1s HUD countdown uses setInterval, not stats/search auto-polling
    assert.equal((js.match(/setInterval\s*\(/g) || []).length, 1);

    assert.equal(css.includes('.fts-hit'), true);
    assert.equal(css.includes('.stats-kpi-grid'), true);
    assert.equal(/https?:\/\//i.test(css), false);
  });
});
