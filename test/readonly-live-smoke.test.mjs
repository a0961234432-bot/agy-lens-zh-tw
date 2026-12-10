import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { getConversationSummary, listConversations } from '../core/db.mjs';
import { buildSubagentHierarchy } from '../core/swarm-reader.mjs';
import { CSP_HEADER, createAgyServer } from '../server/app.mjs';

const GEMINI_ROOT = path.join(os.homedir(), '.gemini');
const activeServers = [];

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

// Metadata-only snapshot of ~/.gemini/config (NEVER reads file contents under config/)
function snapshotDirMetadataOnly(dirPath) {
  const rootStat = fs.statSync(dirPath);
  const entries = fs
    .readdirSync(dirPath, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => {
      const st = fs.statSync(path.join(dirPath, entry.name));
      return {
        name: entry.name,
        isFile: entry.isFile(),
        isDir: entry.isDirectory(),
        size: st.size,
        mtimeMs: st.mtimeMs,
      };
    });
  return {
    rootMtimeMs: rootStat.mtimeMs,
    entryCount: entries.length,
    entries,
  };
}

function snapshotTreeHashes(dirPath) {
  const out = [];
  function walk(curr) {
    const entries = fs
      .readdirSync(curr, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(curr, entry.name);
      const rel = path.relative(dirPath, full);
      const st = fs.statSync(full);
      if (entry.isDirectory()) {
        out.push({ rel, kind: 'dir', mtimeMs: st.mtimeMs });
        walk(full);
      } else if (entry.isFile()) {
        out.push({
          rel,
          kind: 'file',
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: sha256File(full),
        });
      }
    }
  }
  walk(dirPath);
  return out;
}

function pickStaticInactiveBrainDirs(brainDir, count = 3) {
  const dirs = fs
    .readdirSync(brainDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'tempmediaStorage')
    .map((e) => {
      const full = path.join(brainDir, e.name);
      return { name: e.name, full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  // Select oldest completed/inactive directories, avoiding active host sessions at the newest tail
  assert.ok(dirs.length >= count + 1, `Expected >= ${count + 1} brain directories in ${brainDir}`);
  return dirs.slice(0, count);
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

after(async () => {
  for (const srv of activeServers) {
    try {
      await srv.close();
    } catch {
      // ignore
    }
  }
});

describe('D3 & D4 read-only live ~/.gemini smoke check', () => {
  it('queries real ~/.gemini DB & HTTP endpoints with zero writes to config/, static brain dirs, and antigravity-cli DB', async (t) => {
    const configDir = path.join(GEMINI_ROOT, 'config');
    const agyDbPath = path.join(GEMINI_ROOT, 'antigravity', 'conversation_summaries.db');
    const cliDbPath = path.join(GEMINI_ROOT, 'antigravity-cli', 'conversation_summaries.db');
    const brainDir = path.join(GEMINI_ROOT, 'antigravity', 'brain');

    if (
      !fs.existsSync(GEMINI_ROOT) ||
      !fs.existsSync(configDir) ||
      !fs.existsSync(agyDbPath) ||
      !fs.existsSync(cliDbPath) ||
      !fs.existsSync(brainDir)
    ) {
      t.skip('Live ~/.gemini Antigravity installation not present in this environment (CI/clean runner)');
      return;
    }

    // Pre-run snapshots (strictly metadata-only on config/; hashes on static inactive targets)
    const preTopLevel = fs
      .readdirSync(GEMINI_ROOT, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({ name: e.name, isDir: e.isDirectory(), isFile: e.isFile() }));
    const preConfigMeta = snapshotDirMetadataOnly(configDir);
    const preCliDb = {
      size: fs.statSync(cliDbPath).size,
      mtimeMs: fs.statSync(cliDbPath).mtimeMs,
      sha256: sha256File(cliDbPath),
    };
    const staticBrainTargets = pickStaticInactiveBrainDirs(brainDir, 3);
    const preBrainSnapshots = staticBrainTargets.map((t) => ({
      name: t.name,
      entries: snapshotTreeHashes(t.full),
    }));

    // 1. Core DB checks against live ~/.gemini
    const listed = listConversations({ limit: 500 });
    const antigravityConvs = listed.conversations.filter((c) => c.flavor === 'antigravity');
    assert.ok(antigravityConvs.length >= 1, 'Expected >= 1 conversations in antigravity DB');
    for (const conv of antigravityConvs) {
      assert.equal(conv.flavor, 'antigravity');
      assert.equal('raw_summary' in conv, false);
    }

    const firstConv = antigravityConvs[0];
    const single = getConversationSummary(firstConv.conversation_id, { flavor: 'antigravity' });
    assert.ok(single);
    assert.equal(single.conversation_id, firstConv.conversation_id);
    assert.equal(single.flavor, 'antigravity');

    // Verify 1A subagents appear across live conversations
    const subagentParents = new Set(
      listed.conversations
        .filter((c) => c.parent_conversation_id)
        .map((c) => c.parent_conversation_id),
    );
    assert.ok(subagentParents.size >= 1, 'Expected at least 1 live conversation with 1A subagents');
    const sampleRootId = [...subagentParents][0];
    const hierarchy = buildSubagentHierarchy({
      conversations: listed.conversations,
      rootId: sampleRootId,
      flavor: 'antigravity',
    });
    assert.ok(hierarchy.nodes.length >= 2, 'Expected subagent nodes in 1A hierarchy');

    // Pick a static completed conversation (from our inactive list that also exists in DB, or first antigravity conv)
    const staticDbConv =
      antigravityConvs.find((c) => staticBrainTargets.some((b) => b.name === c.conversation_id)) ||
      antigravityConvs[antigravityConvs.length - 1];

    // 2. Ephemeral HTTP server against live ~/.gemini
    const agy = createAgyServer({ port: 0 });
    activeServers.push(agy);
    await agy.start();

    assert.ok(agy.boundPort > 0);
    assert.notEqual(agy.boundPort, 9749);
    assert.notEqual(agy.boundPort, 9750);
    const baseUrl = `http://127.0.0.1:${agy.boundPort}`;

    const healthRes = await httpGet(`${baseUrl}/api/health`);
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.headers['content-security-policy'], CSP_HEADER);
    assert.equal(JSON.parse(healthRes.bodyText).app, 'agy-lens-zh-tw');

    const convsHttp = await httpGet(`${baseUrl}/api/conversations`);
    assert.equal(convsHttp.statusCode, 200);
    assert.equal(convsHttp.headers['content-security-policy'], CSP_HEADER);
    assert.ok(JSON.parse(convsHttp.bodyText).conversations.length >= 1);

    const ovHttp = await httpGet(
      `${baseUrl}/api/conversations/${staticDbConv.conversation_id}/overview?flavor=${staticDbConv.flavor}`,
    );
    assert.equal(ovHttp.statusCode, 200);
    assert.equal(ovHttp.headers['content-security-policy'], CSP_HEADER);
    const ovData = JSON.parse(ovHttp.bodyText);
    assert.equal(ovData.summary.conversation_id, staticDbConv.conversation_id);

    const trHttp = await httpGet(
      `${baseUrl}/api/conversations/${staticDbConv.conversation_id}/transcript?flavor=${staticDbConv.flavor}&limit=20`,
    );
    assert.equal(trHttp.statusCode, 200);
    assert.equal(trHttp.headers['content-security-policy'], CSP_HEADER);
    const trData = JSON.parse(trHttp.bodyText);
    assert.equal(trData.conversationId, staticDbConv.conversation_id);

    await agy.close();

    // Post-run snapshots: verify zero mutations
    const postTopLevel = fs
      .readdirSync(GEMINI_ROOT, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({ name: e.name, isDir: e.isDirectory(), isFile: e.isFile() }));
    const postConfigMeta = snapshotDirMetadataOnly(configDir);
    const postCliDb = {
      size: fs.statSync(cliDbPath).size,
      mtimeMs: fs.statSync(cliDbPath).mtimeMs,
      sha256: sha256File(cliDbPath),
    };
    const postBrainSnapshots = staticBrainTargets.map((t) => ({
      name: t.name,
      entries: snapshotTreeHashes(t.full),
    }));

    assert.deepEqual(postTopLevel, preTopLevel);
    assert.deepEqual(postConfigMeta, preConfigMeta);
    assert.deepEqual(postCliDb, preCliDb);
    assert.deepEqual(postBrainSnapshots, preBrainSnapshots);
  });
});
