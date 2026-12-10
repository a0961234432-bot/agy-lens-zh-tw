import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  getConversationSummary,
  listConversations,
  normalizeTimestamp,
  parseWorkspaceUris,
  searchConversationsFts,
} from '../core/db.mjs';
import {
  buildSubagentHierarchy,
  readMessages,
  readSwarm,
} from '../core/swarm-reader.mjs';

const tempRoots = [];

function createTempGeminiRoot(prefix = 'agy-db-swarm-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function createFullSchemaDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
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
      CREATE VIRTUAL TABLE conversations_fts USING fts5(
        conversation_id UNINDEXED,
        title,
        preview
      );
    `);
  } finally {
    db.close();
  }
}

function createCliSchemaDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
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
    `);
  } finally {
    db.close();
  }
}

function insertSummary(dbPath, row) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(`
      INSERT INTO conversation_summaries (
        conversation_id, title, preview, step_count, last_modified_time,
        workspace_uris, status, source, project_id, agent_name,
        parent_conversation_id, nesting_depth, battle_id, winning_conversation_id,
        not_fully_idle, killed, last_user_input_time, last_user_input_step_index,
        app_data_dir, group_id, raw_summary
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
    `).run(
      row.conversation_id,
      row.title ?? '',
      row.preview ?? '',
      row.step_count ?? 0,
      row.last_modified_time ?? '',
      row.workspace_uris ?? '[]',
      row.status ?? 'CASCADE_RUN_STATUS_IDLE',
      row.source ?? '',
      row.project_id ?? 'proj-1',
      row.agent_name ?? '',
      row.parent_conversation_id ?? '',
      row.nesting_depth ?? 0,
      row.battle_id ?? '',
      row.winning_conversation_id ?? '',
      row.not_fully_idle ?? 0,
      row.killed ?? 0,
      row.last_user_input_time ?? '0001-01-01 00:00:00+00:00',
      row.last_user_input_step_index ?? 0,
      row.app_data_dir ?? '',
      row.group_id ?? '',
      row.raw_summary ?? Buffer.from([0xca, 0xfe, 0xba, 0xbe]),
    );
  } finally {
    db.close();
  }
}

after(() => {
  for (const dir of tempRoots) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('db.mjs synthetic SQLite schemas & normalization', () => {
  it('handles full schema, 0001-01-01 timestamps, integer flags, BLOB omission, and flavor attachment', () => {
    const geminiRoot = createTempGeminiRoot();
    const flavorDir = path.join(geminiRoot, 'antigravity');
    fs.mkdirSync(path.join(flavorDir, 'brain'), { recursive: true });
    const dbPath = path.join(flavorDir, 'conversation_summaries.db');
    createFullSchemaDb(dbPath);

    insertSummary(dbPath, {
      conversation_id: 'conv-main-1',
      title: '主線任務：繁體中文儀表板',
      preview: '建立離線唯讀觀測面板',
      step_count: 42,
      last_modified_time: '2026-12-09 15:54:05.7331724+00:00',
      workspace_uris: JSON.stringify(['file:///a%3A/Gemini%20antigravity']),
      status: 'CASCADE_RUN_STATUS_RUNNING',
      not_fully_idle: 1,
      killed: 0,
      last_user_input_time: '2026-12-09 15:50:00+00:00',
      last_user_input_step_index: 10,
      raw_summary: Buffer.from([0xde, 0xad, 0xbe, 0xef]),
    });

    insertSummary(dbPath, {
      conversation_id: 'conv-sub-uninit',
      title: 'Subagent with uninitialized timestamp',
      preview: 'killed worker',
      step_count: 7,
      last_modified_time: '0001-01-01 00:00:00+00:00',
      workspace_uris: 'not-valid-json',
      status: 'CASCADE_RUN_STATUS_IDLE',
      not_fully_idle: 0,
      killed: 1,
      last_user_input_time: '0001-01-01 00:00:00+00:00',
      raw_summary: Buffer.from([0x01, 0x02, 0x03]),
    });

    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)').run(
        'conv-sub-uninit',
        'conv-main-1',
      );
      db.prepare('INSERT INTO conversations_fts (conversation_id, title, preview) VALUES (?, ?, ?)').run(
        'conv-main-1',
        '主線任務：繁體中文儀表板',
        '建立離線唯讀觀測面板',
      );
    } finally {
      db.close();
    }

    assert.equal(normalizeTimestamp('0001-01-01 00:00:00+00:00'), null);
    assert.equal(normalizeTimestamp('2026-12-09 15:54:05.7331724+00:00'), '2026-12-09T15:54:05.733Z');
    assert.deepEqual(parseWorkspaceUris('not-valid-json'), []);

    const listed = listConversations({ geminiRoot });
    assert.equal(listed.conversations.length, 2);

    // Valid timestamp sorts before null timestamp
    const [first, second] = listed.conversations;
    assert.equal(first.conversation_id, 'conv-main-1');
    assert.equal(first.flavor, 'antigravity');
    assert.equal(first.not_fully_idle, true);
    assert.equal(first.not_fully_idle_int, 1);
    assert.equal(first.killed, false);
    assert.equal(first.killed_int, 0);
    assert.equal(first.last_modified_time, '2026-12-09T15:54:05.733Z');
    assert.equal(first.last_user_input_time, '2026-12-09T15:50:00.000Z');
    assert.deepEqual(first.workspace_uris, ['file:///a%3A/Gemini%20antigravity']);
    assert.equal('raw_summary' in first, false);
    assert.equal(first.raw_summary, undefined);

    assert.equal(second.conversation_id, 'conv-sub-uninit');
    assert.equal(second.flavor, 'antigravity');
    assert.equal(second.parent_conversation_id, 'conv-main-1');
    assert.equal(second.last_modified_time, null);
    assert.equal(second.lastModifiedTimeMs, null);
    assert.equal(second.last_user_input_time, null);
    assert.equal(second.not_fully_idle, false);
    assert.equal(second.not_fully_idle_int, 0);
    assert.equal(second.killed, true);
    assert.equal(second.killed_int, 1);
    assert.deepEqual(second.workspace_uris, []);
    assert.equal('raw_summary' in second, false);

    const summary = getConversationSummary('conv-sub-uninit', { geminiRoot });
    assert.ok(summary);
    assert.equal(summary.flavor, 'antigravity');
    assert.equal(summary.parent_conversation_id, 'conv-main-1');
    assert.equal('raw_summary' in summary, false);

    const missing = getConversationSummary('non-existent-id', { geminiRoot });
    assert.equal(missing, null);

    const ftsRes = searchConversationsFts('主線任務', { geminiRoot });
    assert.equal(ftsRes.usedFts, true);
    assert.equal(ftsRes.conversations.length, 1);
    assert.equal(ftsRes.conversations[0].conversation_id, 'conv-main-1');
  });

  it('supports antigravity-cli-style DB without conversation_parents or conversations_fts', () => {
    const geminiRoot = createTempGeminiRoot();
    const cliDir = path.join(geminiRoot, 'antigravity-cli');
    fs.mkdirSync(path.join(cliDir, 'brain'), { recursive: true });
    const dbPath = path.join(cliDir, 'conversation_summaries.db');
    createCliSchemaDb(dbPath);

    insertSummary(dbPath, {
      conversation_id: 'cli-conv-1',
      title: 'CLI Session Alpha',
      preview: 'Testing fallback without FTS or parents table',
      step_count: 5,
      last_modified_time: '2026-12-09 14:00:00+00:00',
      source: 'CORTEX_TRAJECTORY_SOURCE_CLI',
      not_fully_idle: 0,
      killed: 0,
    });

    const listed = listConversations({ geminiRoot });
    assert.equal(listed.conversations.length, 1);
    assert.equal(listed.conversations[0].flavor, 'antigravity-cli');
    assert.equal(listed.conversations[0].conversation_id, 'cli-conv-1');

    const one = getConversationSummary('cli-conv-1', { geminiRoot });
    assert.ok(one);
    assert.equal(one.flavor, 'antigravity-cli');
    assert.equal(one.source, 'CORTEX_TRAJECTORY_SOURCE_CLI');

    const searchRes = searchConversationsFts('fallback', { geminiRoot });
    assert.equal(searchRes.usedFts, false);
    assert.equal(searchRes.conversations.length, 1);
    assert.equal(searchRes.conversations[0].conversation_id, 'cli-conv-1');
  });
});

describe('swarm-reader.mjs 3-source subagent union, cycle guard, messages, and swarm', () => {
  it('merges 3-source subagents with role/typeName displayName and terminates A -> B -> A cycles', () => {
    const geminiRoot = createTempGeminiRoot();
    const brainDir = path.join(geminiRoot, 'antigravity', 'brain');

    // Setup root-1 -> child-3 -> grandchild-1 via subagents/*.json
    const rootSubagentsDir = path.join(brainDir, 'root-1', '.system_generated', 'subagents');
    fs.mkdirSync(rootSubagentsDir, { recursive: true });
    fs.writeFileSync(
      path.join(rootSubagentsDir, 'child-3.json'),
      JSON.stringify({
        conversationId: 'child-3',
        subagentDescriptor: { typeName: 'teamwork_qa', role: 'Core Test Writer' },
        state: 'SUBAGENT_STATE_ALIVE',
        spawnStepIndex: 5,
        workspaceUris: ['file:///a%3A/Gemini%20antigravity'],
      }),
      'utf8',
    );

    const child3SubagentsDir = path.join(brainDir, 'child-3', '.system_generated', 'subagents');
    fs.mkdirSync(child3SubagentsDir, { recursive: true });
    fs.writeFileSync(
      path.join(child3SubagentsDir, 'grandchild-1.json'),
      JSON.stringify({
        conversationId: 'grandchild-1',
        subagentDescriptor: { role: 'Paladin Auditor' },
        state: 'SUBAGENT_STATE_KILLED',
        spawnStepIndex: 12,
      }),
      'utf8',
    );

    const conversations = [
      {
        conversation_id: 'root-1',
        title: 'Root Commander',
        flavor: 'antigravity',
        status: 'CASCADE_RUN_STATUS_RUNNING',
      },
      {
        conversation_id: 'child-1',
        title: '',
        agent_name: 'SummaryAgent',
        parent_conversation_id: 'root-1',
        flavor: 'antigravity',
      },
      {
        conversation_id: 'child-2',
        title: 'ParentTableChild',
        parent_conversation_id: '',
        parent_id: 'root-1',
        flavor: 'antigravity',
      },
    ];

    const hierarchy = buildSubagentHierarchy({
      conversations,
      rootId: 'root-1',
      geminiRoot,
      flavor: 'antigravity',
    });

    assert.equal(hierarchy.rootId, 'root-1');
    const byId = new Map(hierarchy.nodes.map((n) => [n.conversationId, n]));
    assert.equal(byId.size, 5);
    assert.equal(byId.get('root-1').displayName, 'Root Commander');
    assert.equal(byId.get('child-1').displayName, 'SummaryAgent');
    assert.equal(byId.get('child-2').displayName, 'ParentTableChild');
    assert.equal(byId.get('child-3').displayName, 'Core Test Writer (teamwork_qa)');
    assert.equal(byId.get('child-3').state, 'SUBAGENT_STATE_ALIVE');
    assert.equal(byId.get('child-3').spawnStepIndex, 5);
    assert.equal(byId.get('grandchild-1').displayName, 'Paladin Auditor');
    assert.equal(byId.get('grandchild-1').state, 'SUBAGENT_STATE_KILLED');

    const edgeChild1 = hierarchy.edges.find((e) => e.from === 'root-1' && e.to === 'child-1');
    const edgeChild2 = hierarchy.edges.find((e) => e.from === 'root-1' && e.to === 'child-2');
    const edgeChild3 = hierarchy.edges.find((e) => e.from === 'root-1' && e.to === 'child-3');
    const edgeGrand = hierarchy.edges.find((e) => e.from === 'child-3' && e.to === 'grandchild-1');
    assert.deepEqual(edgeChild1.sources, ['parent_conversation_id']);
    assert.deepEqual(edgeChild2.sources, ['conversation_parents']);
    assert.deepEqual(edgeChild3.sources, ['subagents_json']);
    assert.deepEqual(edgeGrand.sources, ['subagents_json']);
    assert.equal(hierarchy.tree.children.length, 3);

    // Explicit A -> B -> A cycle fixture
    const cycSubA = path.join(brainDir, 'cyc-a', '.system_generated', 'subagents');
    const cycSubB = path.join(brainDir, 'cyc-b', '.system_generated', 'subagents');
    fs.mkdirSync(cycSubA, { recursive: true });
    fs.mkdirSync(cycSubB, { recursive: true });
    fs.writeFileSync(
      path.join(cycSubA, 'cyc-b.json'),
      JSON.stringify({ conversationId: 'cyc-b', subagentDescriptor: { typeName: 'worker', role: 'B' } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(cycSubB, 'cyc-a.json'),
      JSON.stringify({ conversationId: 'cyc-a', subagentDescriptor: { typeName: 'worker', role: 'A' } }),
      'utf8',
    );

    const cyclic = buildSubagentHierarchy({
      conversations: [
        { conversation_id: 'cyc-a', title: 'Node A', parent_conversation_id: 'cyc-b', flavor: 'antigravity' },
        { conversation_id: 'cyc-b', title: 'Node B', parent_conversation_id: 'cyc-a', flavor: 'antigravity' },
      ],
      rootId: 'cyc-a',
      geminiRoot,
      flavor: 'antigravity',
    });

    assert.equal(cyclic.nodes.length, 2);
    const backEdge = cyclic.edges.find((e) => e.from === 'cyc-b' && e.to === 'cyc-a');
    assert.ok(backEdge);
    assert.equal(backEdge.cycleDetected, true);
    assert.equal(cyclic.tree.children.length, 1);
    assert.equal(cyclic.tree.children[0].conversationId, 'cyc-b');
    assert.equal(cyclic.tree.children[0].children.length, 0);
  });

  it('excludes undelivered/ and non-JSON files in messages/ and merges read.json accurately', () => {
    const root = createTempGeminiRoot();
    const convNoMsg = path.join(root, 'conv-no-msg');
    fs.mkdirSync(convNoMsg, { recursive: true });
    assert.deepEqual(readMessages(convNoMsg), {
      available: false,
      reason: 'NO_MESSAGES_DIR',
      unreadCount: 0,
      messages: [],
    });

    const convDir = path.join(root, 'conv-msg');
    const msgDir = path.join(convDir, '.system_generated', 'messages');
    const undeliveredDir = path.join(msgDir, 'undelivered');
    fs.mkdirSync(undeliveredDir, { recursive: true });

    fs.writeFileSync(
      path.join(msgDir, 'msg-2.json'),
      JSON.stringify({
        id: 'msg-2',
        sender: 'child-1',
        recipient: 'root-1',
        timestamp: '2026-12-09T10:05:00.000Z',
        content: 'Second message (read)',
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(msgDir, 'msg-1.json'),
      JSON.stringify({
        id: 'msg-1',
        sender: 'root-1',
        recipient: 'child-1',
        timestamp: '2026-12-09T10:01:00.000Z',
        content: 'First message (unread)',
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(msgDir, 'read.json'),
      JSON.stringify({ 'msg-2': true }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(undeliveredDir, 'pending.json'),
      JSON.stringify({
        id: 'pending-1',
        sender: 'root-1',
        recipient: 'child-1',
        timestamp: '2026-12-09T10:06:00.000Z',
        content: 'Should not appear',
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(msgDir, 'notes.txt'), 'not json', 'utf8');
    fs.writeFileSync(path.join(msgDir, 'corrupt.json'), '{broken json', 'utf8');

    const res = readMessages(convDir);
    assert.equal(res.available, true);
    assert.equal(res.unreadCount, 1);
    assert.equal(res.messages.length, 2);
    assert.equal(res.messages[0].id, 'msg-1');
    assert.equal(res.messages[0].read, false);
    assert.equal(res.messages[1].id, 'msg-2');
    assert.equal(res.messages[1].read, true);
  });

  it('handles swarm/ absent (NO_SWARM_DIR) and swarm/ present', () => {
    const root = createTempGeminiRoot();
    const convNoSwarm = path.join(root, 'conv-no-swarm');
    fs.mkdirSync(convNoSwarm, { recursive: true });
    assert.deepEqual(readSwarm(convNoSwarm), {
      available: false,
      reason: 'NO_SWARM_DIR',
      swarm: null,
      members: [],
      plan: null,
      board: [],
    });

    const convSwarm = path.join(root, 'conv-swarm');
    const swarmDir = path.join(convSwarm, '.system_generated', 'swarm');
    fs.mkdirSync(swarmDir, { recursive: true });
    fs.writeFileSync(path.join(swarmDir, 'swarm.json'), JSON.stringify({ id: 'sw-1', status: 'ACTIVE' }), 'utf8');
    fs.writeFileSync(
      path.join(swarmDir, 'members.json'),
      JSON.stringify([{ id: 'm1', role: 'Sapper' }]),
      'utf8',
    );
    fs.writeFileSync(path.join(swarmDir, 'plan.json'), JSON.stringify({ goal: 'Deploy dashboard' }), 'utf8');
    fs.writeFileSync(
      path.join(swarmDir, 'board.jsonl'),
      `${JSON.stringify({ taskId: 't1', status: 'DONE' })}\n${JSON.stringify({ taskId: 't2', status: 'OPEN' })}\n`,
      'utf8',
    );

    const res = readSwarm(convSwarm);
    assert.equal(res.available, true);
    assert.deepEqual(res.swarm, { id: 'sw-1', status: 'ACTIVE' });
    assert.deepEqual(res.members, [{ id: 'm1', role: 'Sapper' }]);
    assert.deepEqual(res.plan, { goal: 'Deploy dashboard' });
    assert.deepEqual(res.board, [
      { taskId: 't1', status: 'DONE' },
      { taskId: 't2', status: 'OPEN' },
    ]);
  });
});
