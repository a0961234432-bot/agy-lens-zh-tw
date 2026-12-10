import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

import {
  isValidCommitHash,
  listSnapshots,
  readSnapshotDiff,
} from '../core/snapshot-reader.mjs';
import { CSP_HEADER, createAgyServer } from '../server/app.mjs';
import { computeStageLayout, formatStageLabel } from '../web/pixel-stage.js';
import {
  ACTIONS,
  FRAMES_PER_ACTION,
  buildActionFrames,
  createActorAnimator,
  createRoamingSim,
} from '../web/stage-anim.js';
import {
  STAGE_HEIGHT,
  getSkyTheme,
  classifyToolBadge,
  computeCampPropsLayout,
} from '../web/stage-scenery.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function assertSecurityHeaders(res) {
  assert.equal(res.headers['content-security-policy'], CSP_HEADER);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['referrer-policy'], 'no-referrer');
}

function httpRequest(urlStr, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(urlStr, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          bodyText: buf.toString('utf8'),
          bodyBuf: buf,
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function buildRichGeminiFixture() {
  const geminiRoot = makeTempDir('agy-server-fixture-');
  const flavorDir = path.join(geminiRoot, 'antigravity');
  const brainDir = path.join(flavorDir, 'brain');
  fs.mkdirSync(brainDir, { recursive: true });

  const dbPath = path.join(flavorDir, 'conversation_summaries.db');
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
    `);
    const insert = db.prepare(`
      INSERT INTO conversation_summaries (
        conversation_id, title, preview, step_count, last_modified_time,
        workspace_uris, status, source, project_id, agent_name,
        parent_conversation_id, nesting_depth, battle_id, winning_conversation_id,
        not_fully_idle, killed, last_user_input_time, last_user_input_step_index,
        app_data_dir, group_id, raw_summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      'conv-1',
      '測試主線任務',
      '主線摘要',
      3,
      '2026-12-09 15:00:00+00:00',
      JSON.stringify(['file:///a%3A/Gemini%20antigravity']),
      'CASCADE_RUN_STATUS_RUNNING',
      '',
      'proj-1',
      'Commander',
      '',
      0,
      '',
      '',
      0,
      0,
      '2026-12-09 14:59:00+00:00',
      0,
      '',
      '',
      Buffer.from([0xaa, 0xbb]),
    );
    insert.run(
      'sub-1',
      '',
      '',
      1,
      '0001-01-01 00:00:00+00:00',
      '[]',
      'CASCADE_RUN_STATUS_IDLE',
      '',
      'proj-1',
      '',
      'conv-1',
      1,
      '',
      '',
      0,
      0,
      '0001-01-01 00:00:00+00:00',
      0,
      '',
      '',
      Buffer.from([0xcc]),
    );
    insert.run(
      'conv-nogit',
      '無 Git 目錄對話',
      '測試 NO_BRAIN_GIT_REPO',
      1,
      '2026-12-09 12:00:00+00:00',
      '[]',
      'CASCADE_RUN_STATUS_IDLE',
      '',
      'proj-1',
      '',
      '',
      0,
      '',
      '',
      0,
      0,
      '0001-01-01 00:00:00+00:00',
      0,
      '',
      '',
      Buffer.from([0xdd]),
    );
  } finally {
    db.close();
  }

  // conv-1 brain layout
  const conv1 = path.join(brainDir, 'conv-1');
  const sys1 = path.join(conv1, '.system_generated');
  fs.mkdirSync(path.join(sys1, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(sys1, 'subagents'), { recursive: true });
  fs.mkdirSync(path.join(sys1, 'messages', 'undelivered'), { recursive: true });
  fs.mkdirSync(path.join(sys1, 'steps', '1'), { recursive: true });
  fs.mkdirSync(path.join(sys1, 'steps', '3'), { recursive: true });
  fs.mkdirSync(path.join(conv1, 'scratch'), { recursive: true });
  fs.mkdirSync(path.join(conv1, '.user_uploaded'), { recursive: true });

  // Artifacts (including .html/.svg XSS guard checks)
  fs.writeFileSync(path.join(conv1, 'walkthrough.md'), '# 任務報告\n\n完成驗收。\n', 'utf8');
  fs.writeFileSync(
    path.join(conv1, 'walkthrough.md.metadata.json'),
    JSON.stringify({ summary: '驗收摘要', updatedAt: '2026-12-09T15:00:00Z', userFacing: true }),
    'utf8',
  );
  fs.writeFileSync(path.join(conv1, 'evil.html'), '<script>alert(1)</script>', 'utf8');
  fs.writeFileSync(path.join(conv1, 'diagram.svg'), '<svg onload="alert(1)"></svg>', 'utf8');
  fs.writeFileSync(path.join(conv1, 'scratch', 'notes.txt'), 'scratch-note', 'utf8');
  fs.writeFileSync(path.join(conv1, '.user_uploaded', 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  // Set deterministic mtimeMs so 'scratch/notes.txt' (not alphabetically first) is newest
  const baseSec = 1_765_000_000;
  fs.utimesSync(path.join(conv1, 'diagram.svg'), baseSec + 10, baseSec + 10);
  fs.utimesSync(path.join(conv1, 'evil.html'), baseSec + 20, baseSec + 20);
  fs.utimesSync(path.join(conv1, 'walkthrough.md'), baseSec + 30, baseSec + 30);
  fs.utimesSync(path.join(conv1, '.user_uploaded', 'pic.png'), baseSec + 40, baseSec + 40);
  fs.utimesSync(path.join(conv1, 'scratch', 'notes.txt'), baseSec + 100, baseSec + 100);

  // Subagents & messages
  fs.writeFileSync(
    path.join(sys1, 'subagents', 'sub-1.json'),
    JSON.stringify({
      conversationId: 'sub-1',
      subagentDescriptor: { typeName: 'teamwork_qa', role: 'Tester' },
      state: 'SUBAGENT_STATE_ALIVE',
      spawnStepIndex: 1,
    }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(sys1, 'messages', 'm1.json'),
    JSON.stringify({
      id: 'm1',
      sender: 'conv-1',
      recipient: 'sub-1',
      timestamp: '2026-12-09T15:00:10Z',
      content: '開始測試',
    }),
    'utf8',
  );
  fs.writeFileSync(path.join(sys1, 'messages', 'read.json'), '{}', 'utf8');
  fs.writeFileSync(
    path.join(sys1, 'messages', 'undelivered', 'u1.json'),
    JSON.stringify({ id: 'u1', content: 'hidden' }),
    'utf8',
  );

  // Rewound transcript (5 physical lines, 3 active steps, rewindCount=1; line 3 has step_index=1)
  const nowIso = '2026-12-09T15:00:00.000Z';
  const shortSteps = [
    { step_index: 0, type: 'USER_INPUT', content: '初始請求', created_at: nowIso },
    { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1500, output_tokens: 100, content: 'old-branch', created_at: nowIso },
    { step_index: 2, type: 'GENERIC', content: 'old-generic', created_at: nowIso },
    { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 250, content: 'truncated...', truncated_fields: ['content'], created_at: nowIso },
    { step_index: 2, type: 'GENERIC', content: 'active-done', created_at: nowIso },
  ];
  const fullSteps = shortSteps.map((s, idx) =>
    idx === 3 ? { ...s, content: '完整未截斷的繁體中文內容', truncated_fields: [] } : s,
  );
  fs.writeFileSync(
    path.join(sys1, 'logs', 'transcript.jsonl'),
    shortSteps.map((s) => JSON.stringify(s)).join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(sys1, 'logs', 'transcript_full.jsonl'),
    fullSteps.map((s) => JSON.stringify(s)).join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(path.join(sys1, 'steps', '1', 'output.txt'), 'line-1-old-output', 'utf8');
  fs.writeFileSync(path.join(sys1, 'steps', '3', 'output.txt'), 'line-3-rewound-output', 'utf8');

  // Git snapshot repo inside conv-1
  runGit(conv1, ['init']);
  runGit(conv1, ['config', 'user.name', 'Test Bot']);
  runGit(conv1, ['config', 'user.email', 'test@example.local']);
  runGit(conv1, ['add', 'walkthrough.md']);
  runGit(conv1, ['commit', '-m', 'snapshot-1: add walkthrough']);

  // conv-nogit (no .git dir)
  const convNoGit = path.join(brainDir, 'conv-nogit');
  fs.mkdirSync(path.join(convNoGit, '.system_generated', 'logs'), { recursive: true });
  fs.writeFileSync(
    path.join(convNoGit, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'no git' }) + '\n',
    'utf8',
  );

  return { geminiRoot, conv1, convNoGit };
}

after(async () => {
  for (const srv of activeServers) {
    try {
      await srv.close();
    } catch {
      // ignore close errors
    }
  }
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('snapshot-reader.mjs synthetic Git repo & read-only guarantees', () => {
  it('returns NO_BRAIN_GIT_REPO when .git is absent and rejects invalid commit hashes', async () => {
    const noGitDir = makeTempDir('agy-nogit-');
    const snaps = await listSnapshots(noGitDir);
    assert.deepEqual(snaps, {
      available: false,
      reason: 'NO_BRAIN_GIT_REPO',
      commits: [],
    });

    const diff = await readSnapshotDiff(noGitDir, 'abcdef1');
    assert.deepEqual(diff, {
      available: false,
      reason: 'NO_BRAIN_GIT_REPO',
    });

    assert.equal(isValidCommitHash('abcdef1'), true);
    assert.equal(isValidCommitHash('HEAD;calc'), false);
    assert.equal(isValidCommitHash('../abc'), false);

    await assert.rejects(() => readSnapshotDiff(noGitDir, 'HEAD;calc'), {
      code: 'INVALID_COMMIT_HASH',
    });
    await assert.rejects(() => readSnapshotDiff(noGitDir, '../abc'), {
      code: 'INVALID_COMMIT_HASH',
    });
  });

  it('reads commits and diff from synthetic git repo without creating .git/index.lock', async () => {
    const repoDir = makeTempDir('agy-git-');
    runGit(repoDir, ['init']);
    runGit(repoDir, ['config', 'user.name', 'Test User']);
    runGit(repoDir, ['config', 'user.email', 'test@example.local']);

    fs.writeFileSync(path.join(repoDir, 'note.md'), 'first version\n', 'utf8');
    runGit(repoDir, ['add', 'note.md']);
    runGit(repoDir, ['commit', '-m', 'Initial snapshot']);

    fs.writeFileSync(path.join(repoDir, 'plan.md'), 'second file content\n', 'utf8');
    runGit(repoDir, ['add', 'plan.md']);
    runGit(repoDir, ['commit', '-m', 'Add plan.md']);

    const lockPath = path.join(repoDir, '.git', 'index.lock');
    assert.equal(fs.existsSync(lockPath), false);

    const listed = await listSnapshots(repoDir);
    assert.equal(listed.available, true);
    assert.equal(listed.commits.length, 2);
    assert.equal(listed.commits[0].subject, 'Add plan.md');
    assert.equal(listed.commits[1].subject, 'Initial snapshot');
    assert.equal(fs.existsSync(lockPath), false);

    const diff = await readSnapshotDiff(repoDir, listed.commits[0].hash);
    assert.equal(diff.available, true);
    assert.equal(diff.commitHash, listed.commits[0].hash);
    assert.equal(diff.diffText.includes('plan.md'), true);
    assert.equal(diff.diffText.includes('second file content'), true);
    assert.equal(fs.existsSync(lockPath), false);
  });
});

describe('server/app.mjs HTTP endpoints, ETag, CSP, SSE live push, and admin shutdown', () => {
  it('serves all API routes, static assets, CSP, ETag 304, XSS MIME guard, SSE push, and shutdown token guard', async () => {
    const { geminiRoot, conv1 } = buildRichGeminiFixture();
    const token = 'test-shutdown-token-123';
    const agy = createAgyServer({
      port: 0,
      geminiRoot,
      shutdownToken: token,
    });
    activeServers.push(agy);
    await agy.start();

    assert.ok(agy.boundPort > 0);
    assert.notEqual(agy.boundPort, 9749);
    assert.notEqual(agy.boundPort, 9750);
    const baseUrl = `http://127.0.0.1:${agy.boundPort}`;

    // 1. /api/health
    const healthRes = await httpRequest(`${baseUrl}/api/health`);
    assert.equal(healthRes.statusCode, 200);
    assertSecurityHeaders(healthRes);
    const health = JSON.parse(healthRes.bodyText);
    assert.equal(health.ok, true);
    assert.equal(health.app, 'agy-lens-zh-tw');
    assert.equal(health.host, '127.0.0.1');
    assert.equal(health.port, agy.boundPort);

    // 2. /api/conversations + ETag 304
    const convsRes = await httpRequest(`${baseUrl}/api/conversations`);
    assert.equal(convsRes.statusCode, 200);
    assertSecurityHeaders(convsRes);
    assert.ok(convsRes.headers.etag);
    const convsBody = JSON.parse(convsRes.bodyText);
    assert.equal(convsBody.conversations.length, 3);

    const convs304 = await httpRequest(`${baseUrl}/api/conversations`, {
      headers: { 'If-None-Match': convsRes.headers.etag },
    });
    assert.equal(convs304.statusCode, 304);
    assertSecurityHeaders(convs304);

    // 3. /overview
    const ovRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/overview`);
    assert.equal(ovRes.statusCode, 200);
    assertSecurityHeaders(ovRes);
    const ov = JSON.parse(ovRes.bodyText);
    assert.equal(ov.summary.conversation_id, 'conv-1');
    assert.equal(ov.rewindCount, 1);
    assert.equal(ov.hierarchy.nodes.length, 2);
    assert.equal(ov.messageSummary.unreadCount, 1);
    assert.equal(ov.gitAvailable, true);
    assert.equal(ov.swarmAvailable, false);

    // 4. /transcript with ?offset=1&limit=2
    const trRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/transcript?offset=1&limit=2`);
    assert.equal(trRes.statusCode, 200);
    assertSecurityHeaders(trRes);
    const tr = JSON.parse(trRes.bodyText);
    assert.equal(tr.totalLines, 5);
    assert.equal(tr.activeCount, 3);
    assert.equal(tr.offset, 1);
    assert.equal(tr.limit, 2);
    assert.equal(tr.rewindCount, 1);
    assert.equal(tr.steps.length, 2);
    assert.equal(tr.steps[0].lineNumber, 3);
    assert.equal(tr.steps[0].step_index, 1);
    assert.equal(tr.metrics1c.currentContextTokens, 10_250);

    // 5. /steps/:lineNumber/full (200 + steps/<lineNumber>/output.txt, 404, 409)
    const fullOk = await httpRequest(`${baseUrl}/api/conversations/conv-1/steps/3/full?stepIndex=1`);
    assert.equal(fullOk.statusCode, 200);
    assertSecurityHeaders(fullOk);
    const fullData = JSON.parse(fullOk.bodyText);
    assert.equal(fullData.lineNumber, 3);
    assert.equal(fullData.step.content, '完整未截斷的繁體中文內容');
    assert.deepEqual(fullData.stepOutput, {
      available: true,
      stepDir: 'steps/3',
      content: 'line-3-rewound-output',
    });

    const fullMissing = await httpRequest(`${baseUrl}/api/conversations/conv-1/steps/99/full`);
    assert.equal(fullMissing.statusCode, 404);
    assertSecurityHeaders(fullMissing);

    const fullMismatch = await httpRequest(`${baseUrl}/api/conversations/conv-1/steps/3/full?stepIndex=99`);
    assert.equal(fullMismatch.statusCode, 409);
    assertSecurityHeaders(fullMismatch);
    assert.equal(JSON.parse(fullMismatch.bodyText).error, 'STEP_INDEX_MISMATCH');

    // 6. /artifacts & /artifacts/* (including XSS MIME guard and 403 traversal)
    const artListRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/artifacts`);
    assert.equal(artListRes.statusCode, 200);
    assertSecurityHeaders(artListRes);
    const artList = JSON.parse(artListRes.bodyText);
    assert.equal(artList.available, true);
    assert.ok(artList.files.some((f) => f.path === 'walkthrough.md' && f.metadata?.summary === '驗收摘要'));
    assert.equal(artList.files[0].path, 'diagram.svg');
    assert.equal(artList.recentFiles[0].path, 'scratch/notes.txt');
    assert.equal(artList.recentFiles[1].path, '.user_uploaded/pic.png');

    // 6b. activePhase present on /overview and /transcript, and new UI elements present in index.html
    const ovCheck = JSON.parse((await httpRequest(`${baseUrl}/api/conversations/conv-1/overview`)).bodyText);
    const trCheck = JSON.parse((await httpRequest(`${baseUrl}/api/conversations/conv-1/transcript`)).bodyText);
    assert.ok(ovCheck.activePhase?.phaseId && ovCheck.activePhase?.labelZh);
    assert.equal(trCheck.activePhase.phaseId, ovCheck.activePhase.phaseId);
    const indexHtml = (await httpRequest(`${baseUrl}/`)).bodyText;
    assert.equal(indexHtml.includes('id="live-phase-strip"'), true);
    assert.equal(indexHtml.includes('id="recent-artifacts-bar"'), true);

    const mdRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/artifacts/walkthrough.md`);
    assert.equal(mdRes.statusCode, 200);
    assertSecurityHeaders(mdRes);
    assert.equal(mdRes.headers['content-type'], 'text/markdown; charset=utf-8');

    const htmlRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/artifacts/evil.html`);
    assert.equal(htmlRes.statusCode, 200);
    assertSecurityHeaders(htmlRes);
    assert.equal(htmlRes.headers['content-type'], 'text/plain; charset=utf-8');

    const svgRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/artifacts/diagram.svg`);
    assert.equal(svgRes.statusCode, 200);
    assertSecurityHeaders(svgRes);
    assert.equal(svgRes.headers['content-type'], 'text/plain; charset=utf-8');

    const traversalRes = await httpRequest(
      `${baseUrl}/api/conversations/conv-1/artifacts/..%2F..%2Fconfig%2Fconfig.json`,
    );
    assert.equal(traversalRes.statusCode, 403);
    assertSecurityHeaders(traversalRes);

    // 7. /snapshots (repo present + commit diff, and NO_BRAIN_GIT_REPO)
    const snapsRes = await httpRequest(`${baseUrl}/api/conversations/conv-1/snapshots`);
    assert.equal(snapsRes.statusCode, 200);
    assertSecurityHeaders(snapsRes);
    const snaps = JSON.parse(snapsRes.bodyText);
    assert.equal(snaps.available, true);
    assert.equal(snaps.commits.length, 1);

    const snapDiffRes = await httpRequest(
      `${baseUrl}/api/conversations/conv-1/snapshots?commit=${snaps.commits[0].hash}`,
    );
    assert.equal(snapDiffRes.statusCode, 200);
    assertSecurityHeaders(snapDiffRes);
    const snapDiff = JSON.parse(snapDiffRes.bodyText);
    assert.equal(snapDiff.available, true);
    assert.equal(snapDiff.diffText.includes('walkthrough.md'), true);

    const noGitRes = await httpRequest(`${baseUrl}/api/conversations/conv-nogit/snapshots`);
    assert.equal(noGitRes.statusCode, 200);
    assertSecurityHeaders(noGitRes);
    assert.deepEqual(JSON.parse(noGitRes.bodyText), {
      available: false,
      reason: 'NO_BRAIN_GIT_REPO',
      commits: [],
    });

    // 8. Static web assets & ETag 304
    for (const assetPath of [
      '/',
      '/styles.css',
      '/pixel-stage.js',
      '/stage-anim.js',
      '/stage-scenery.js',
      '/chiptune-sfx.js',
      '/app.js',
    ]) {
      const assetRes = await httpRequest(`${baseUrl}${assetPath}`);
      assert.equal(assetRes.statusCode, 200);
      assertSecurityHeaders(assetRes);
      assert.ok(assetRes.headers.etag);

      const asset304 = await httpRequest(`${baseUrl}${assetPath}`, {
        headers: { 'If-None-Match': assetRes.headers.etag },
      });
      assert.equal(asset304.statusCode, 304);
      assertSecurityHeaders(asset304);
    }

    // 9. /api/events SSE live push
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        req.destroy();
        reject(new Error('Timed out waiting for SSE transcript_changed event'));
      }, 6000);

      let buffer = '';
      let appended = false;
      const req = http.get(
        `${baseUrl}/api/events?flavor=antigravity&conversationId=conv-1`,
        (res) => {
          try {
            assert.equal(res.statusCode, 200);
            assertSecurityHeaders(res);
            assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
          } catch (err) {
            clearTimeout(timer);
            req.destroy();
            reject(err);
            return;
          }

          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            buffer += chunk;
            if (!appended && buffer.includes('event: ready')) {
              appended = true;
              const tp = path.join(conv1, '.system_generated', 'logs', 'transcript.jsonl');
              fs.appendFileSync(
                tp,
                JSON.stringify({ step_index: 3, type: 'USER_INPUT', content: 'SSE live event' }) + '\n',
                'utf8',
              );
            }
            if (buffer.includes('event: transcript_changed')) {
              clearTimeout(timer);
              res.destroy();
              req.destroy();
              resolve();
            }
          });
        },
      );
      req.on('error', (err) => {
        if (err.code === 'ECONNRESET') return;
        clearTimeout(timer);
        reject(err);
      });
    });

    // 10. POST /api/admin/shutdown (403 without/wrong token, 200 with valid token)
    const shutMissing = await httpRequest(`${baseUrl}/api/admin/shutdown`, { method: 'POST' });
    assert.equal(shutMissing.statusCode, 403);
    assertSecurityHeaders(shutMissing);

    const shutWrong = await httpRequest(`${baseUrl}/api/admin/shutdown`, {
      method: 'POST',
      headers: { 'X-AGY-Shutdown-Token': 'wrong-token' },
    });
    assert.equal(shutWrong.statusCode, 403);
    assertSecurityHeaders(shutWrong);

    const shutOk = await httpRequest(`${baseUrl}/api/admin/shutdown`, {
      method: 'POST',
      headers: { 'X-AGY-Shutdown-Token': token },
    });
    assert.equal(shutOk.statusCode, 200);
    assertSecurityHeaders(shutOk);
    assert.deepEqual(JSON.parse(shutOk.bodyText), { ok: true, shuttingDown: true });
  });
});

describe('launcher/agy-ctl.mjs foreign-service protection & start/status/stop lifecycle', () => {
  it('refuses to overwrite or kill a non-agy-lens-zh-tw service and leaves no state.json', async () => {
    const tmpDir = makeTempDir('agy-ctl-foreign-');
    const stateFile = path.join(tmpDir, 'state.json');
    const ctlEntry = path.join(REPO_ROOT, 'launcher', 'agy-ctl.mjs');

    let mockHits = 0;
    const mockServer = http.createServer((req, res) => {
      mockHits++;
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, app: 'other-service' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const mockPort = mockServer.address().port;

    try {
      let startErr = null;
      try {
        await execFileAsync(
          process.execPath,
          [ctlEntry, 'start', '--port', String(mockPort), '--no-browser', '--state-file', stateFile],
          { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
        );
      } catch (err) {
        startErr = err;
      }
      assert.ok(startErr, 'Expected agy-ctl.mjs start to fail against foreign service');
      assert.equal(startErr.code, 1);
      assert.equal(String(startErr.stderr).includes('other-service'), true);
      assert.equal(fs.existsSync(stateFile), false);
      assert.ok(mockHits >= 1);

      let stopErr = null;
      try {
        await execFileAsync(
          process.execPath,
          [ctlEntry, 'stop', '--port', String(mockPort), '--state-file', stateFile],
          { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
        );
      } catch (err) {
        stopErr = err;
      }
      assert.ok(stopErr, 'Expected agy-ctl.mjs stop to refuse stopping foreign service');
      assert.equal(stopErr.code, 1);
      assert.equal(String(stopErr.stderr).includes('other-service'), true);

      // Mock server must still be alive and responding
      const aliveRes = await httpRequest(`http://127.0.0.1:${mockPort}/api/health`);
      assert.equal(aliveRes.statusCode, 200);
      assert.equal(JSON.parse(aliveRes.bodyText).app, 'other-service');
    } finally {
      await new Promise((resolve) => mockServer.close(resolve));
    }
  });

  it('runs full start -> status -> stop lifecycle with BOM-free state.json on an ephemeral port', async () => {
    const { geminiRoot } = buildRichGeminiFixture();
    const tmpDir = makeTempDir('agy-ctl-life-');
    const stateFile = path.join(tmpDir, 'state.json');
    const ctlEntry = path.join(REPO_ROOT, 'launcher', 'agy-ctl.mjs');
    const freePort = await getFreePort();

    try {
      const startRes = spawnSync(
        process.execPath,
        [
          ctlEntry,
          'start',
          '--port',
          String(freePort),
          '--no-browser',
          '--state-file',
          stateFile,
          '--gemini-root',
          geminiRoot,
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 15_000 },
      );
      assert.equal(startRes.status, 0, `start failed: ${startRes.stderr}`);
      assert.equal(fs.existsSync(stateFile), true);

      const stateBuf = fs.readFileSync(stateFile);
      const hasBom =
        stateBuf.length >= 3 &&
        stateBuf[0] === 0xef &&
        stateBuf[1] === 0xbb &&
        stateBuf[2] === 0xbf;
      assert.equal(hasBom, false);

      const stateObj = JSON.parse(stateBuf.toString('utf8'));
      assert.equal(stateObj.app, 'agy-lens-zh-tw');
      assert.equal(stateObj.port, freePort);
      assert.equal(stateObj.host, '127.0.0.1');
      assert.ok(Number.isInteger(stateObj.pid) && stateObj.pid > 0);
      assert.ok(typeof stateObj.shutdownToken === 'string' && stateObj.shutdownToken.length > 0);

      const statusRes = spawnSync(
        process.execPath,
        [ctlEntry, 'status', '--port', String(freePort), '--state-file', stateFile],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
      );
      assert.equal(statusRes.status, 0, `status failed: ${statusRes.stderr}`);
      assert.equal(statusRes.stdout.includes('RUNNING'), true);

      const stopRes = spawnSync(
        process.execPath,
        [ctlEntry, 'stop', '--port', String(freePort), '--state-file', stateFile],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
      );
      assert.equal(stopRes.status, 0, `stop failed: ${stopRes.stderr}`);
      assert.equal(fs.existsSync(stateFile), false);

      const statusStopped = spawnSync(
        process.execPath,
        [ctlEntry, 'status', '--port', String(freePort), '--state-file', stateFile],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 10_000 },
      );
      assert.equal(statusStopped.status, 0);
      assert.equal(statusStopped.stdout.includes('STOPPED'), true);
    } finally {
      // Safety net cleanup in case stop failed
      spawnSync(
        process.execPath,
        [ctlEntry, 'stop', '--port', String(freePort), '--state-file', stateFile],
        { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true, timeout: 5000 },
      );
    }
  });
});

describe('web/pixel-stage.js responsive layout & non-overlapping slots', () => {
  it('places 14 agents without any overlap and keeps active agents closer to campfire than killed ones', () => {
    const nodes = [
      { conversationId: 'root-conv', displayName: 'Project BluePrint', status: 'CASCADE_RUN_STATUS_RUNNING' },
      { conversationId: 'sub-killed-1', displayName: 'Spec Miner (teamwork_spec_miner)', killed: true },
      { conversationId: 'sub-idle-1', displayName: 'AGY Lens Phase 1 Team (teamwork)', status: 'CASCADE_RUN_STATUS_IDLE' },
      { conversationId: 'sub-run-1', displayName: 'M2 Implementer (teamwork_implementer)', status: 'CASCADE_RUN_STATUS_RUNNING' },
      ...Array.from({ length: 10 }, (_, idx) => ({
        conversationId: `sub-extra-${idx}`,
        displayName: `Worker ${idx + 1} (teamwork_implementer)`,
        killed: idx % 2 === 0,
        status: idx % 2 === 0 ? 'CASCADE_RUN_STATUS_IDLE' : 'CASCADE_RUN_STATUS_RUNNING',
      })),
    ];

    const layout = computeStageLayout(nodes, 'root-conv', 960, 188);
    assert.equal(layout.positions.size, 14);
    assert.ok(layout.stageWidth >= 960);

    const coords = [...layout.positions.entries()];
    for (let i = 0; i < coords.length; i++) {
      const [idA, posA] = coords[i];
      assert.ok(posA.x >= 48 && posA.x <= layout.stageWidth - 48, `${idA} out of horizontal padding`);
      for (let j = i + 1; j < coords.length; j++) {
        const [idB, posB] = coords[j];
        const dx = Math.abs(posA.x - posB.x);
        assert.ok(dx >= 110, `Expected >= 110px separation between ${idA} and ${idB}, got ${dx}`);
      }
    }

    const activeDist = Math.abs(layout.positions.get('sub-run-1').x - layout.campX);
    const killedDist = Math.abs(layout.positions.get('sub-killed-1').x - layout.campX);
    assert.ok(activeDist < killedDist, `Expected running (${activeDist}) closer to campfire than killed (${killedDist})`);
  });

  it('strips trailing parenthetical type suffix in formatStageLabel with id fallback', () => {
    assert.equal(formatStageLabel('M2 Implementer (teamwork_implementer)', 'abcdef123456'), 'M2 Implementer');
    assert.equal(formatStageLabel('AGY Lens Phase 1 Team', 'abcdef123456'), 'AGY Lens Phase 1 Team');
    assert.equal(formatStageLabel('', 'abcdef123456'), 'abcdef12');
  });
});

describe('web/stage-anim.js animation engine', () => {
  it('builds 5 actions x 4 frames of 16x16 grids without mutating input', () => {
    const sampleGrid = [
      '......YYYY......',
      '.....YYYYYY.....',
      '.....YYWWYY.....',
      '....SSSSSSSS....',
      '....SSKKSSKK....',
      '....SSSSSSSS....',
      '...BBBBBBBBBB...',
      '..BBBBYYYYBBBB..',
      '..BBB.BBBB.BBB..',
      '..RR..BBBB..YY..',
      '..RR..BBBB..YY..',
      '......BBBB......',
      '.....BB..BB.....',
      '.....BB..BB.....',
      '....DDD..DDD....',
      '................',
    ];
    const snapshot = [...sampleGrid];
    const frames = buildActionFrames(sampleGrid);

    assert.deepEqual(sampleGrid, snapshot, 'Input grid must not be mutated');
    assert.deepEqual(Object.keys(frames).sort(), [...ACTIONS].sort());

    for (const action of ACTIONS) {
      assert.equal(frames[action].length, FRAMES_PER_ACTION);
      for (const frame of frames[action]) {
        assert.equal(frame.length, 16);
        for (const row of frame) {
          assert.equal(row.length, 16);
        }
      }
    }

    assert.notDeepEqual(frames.walk[1], frames.walk[0], 'walk[1] must differ from walk[0]');
    assert.notDeepEqual(frames.cast[1], frames.cast[0], 'cast[1] must differ from cast[0]');
  });

  it('transitions actor animator through spawn walk -> idle -> cast -> sit -> retire', () => {
    const anim = createActorAnimator({
      id: 'actor-1',
      initialState: 'IDLE',
      spawnFromX: -30,
      slotX: 200,
      slotY: 100,
    });

    assert.equal(anim.snapshot.action, 'walk');

    for (let i = 0; i < 200; i++) {
      anim.update(16, { state: 'IDLE', slotX: 200, slotY: 100 });
    }
    assert.equal(anim.snapshot.x, 200);
    assert.equal(anim.snapshot.action, 'idle');

    anim.update(16, { state: 'RUNNING', slotX: 200, slotY: 100 });
    assert.equal(anim.snapshot.action, 'cast');

    anim.update(16, { state: 'IDLE', slotX: 200, slotY: 100 });
    assert.equal(anim.snapshot.action, 'sit');
    for (let i = 0; i < 40; i++) {
      anim.update(16, { state: 'IDLE', slotX: 200, slotY: 100 });
    }
    assert.equal(anim.snapshot.action, 'sit');
    assert.equal(anim.snapshot.frame, 3);

    anim.update(16, { state: 'KILLED', slotX: 200, slotY: 100 });
    assert.equal(anim.snapshot.action, 'retire');
    for (let i = 0; i < 40; i++) {
      anim.update(16, { state: 'KILLED', slotX: 200, slotY: 100 });
    }
    assert.equal(anim.snapshot.action, 'retire');
    assert.ok(anim.snapshot.alpha <= 0.6, `Expected faded alpha <= 0.6, got ${anim.snapshot.alpha}`);
  });

  it('keeps roaming actors inside bounds with >=34px separation, supports pinning, and returns home when turned off', () => {
    const sim = createRoamingSim({
      seed: 42,
      width: 960,
      height: 188,
      groundTop: 94,
      groundBottom: 135,
    });

    const actors = Array.from({ length: 8 }, (_, idx) => {
      const homeX = 95 + idx * 110;
      return { id: `a-${idx}`, homeX, homeY: 110, x: homeX, y: 110 };
    });
    sim.syncActors(actors);

    let lastStep = [];
    for (let i = 0; i < 600; i++) {
      lastStep = sim.step(16);
      for (const a of lastStep) {
        assert.ok(a.x >= 40 && a.x <= 920, `${a.id} x=${a.x} out of [40, 920]`);
        assert.ok(a.y >= 94 && a.y <= 135, `${a.id} y=${a.y} out of [94, 135]`);
      }
    }

    for (let i = 0; i < lastStep.length; i++) {
      for (let j = i + 1; j < lastStep.length; j++) {
        const d = Math.hypot(lastStep[i].x - lastStep[j].x, lastStep[i].y - lastStep[j].y);
        assert.ok(d >= 33.5, `Expected separation >= 33.5 between ${lastStep[i].id} and ${lastStep[j].id}, got ${d}`);
      }
    }

    sim.setPinned('a-0');
    const pinnedBefore = sim.step(16).find((a) => a.id === 'a-0');
    let pinnedAfter = pinnedBefore;
    for (let i = 0; i < 100; i++) {
      pinnedAfter = sim.step(16).find((a) => a.id === 'a-0');
    }
    assert.equal(pinnedAfter.x, pinnedBefore.x);
    assert.equal(pinnedAfter.y, pinnedBefore.y);

    sim.setPinned(null);
    sim.setLifeMode(false);
    for (let i = 0; i < 3000 && !sim.allHome(); i++) {
      sim.step(16);
    }
    assert.equal(sim.allHome(), true);
  });
});

describe('web/stage-scenery.js sky themes, tool badges & camp props', () => {
  it('selects dawn/day/dusk/night sky themes by hour and applies warn/overload alert tints', () => {
    assert.equal(getSkyTheme(6).period, 'dawn');
    assert.equal(getSkyTheme(12).period, 'day');
    assert.equal(getSkyTheme(17).period, 'dusk');
    assert.equal(getSkyTheme(23).period, 'night');
    assert.equal(getSkyTheme(2).period, 'night');

    const normal = getSkyTheme(12, { compactionRatio: 0.5, overflow: false });
    assert.equal(normal.alertLevel, 'normal');
    assert.equal(normal.alertTint, null);

    const warn = getSkyTheme(12, { compactionRatio: 0.9, overflow: false });
    assert.equal(warn.alertLevel, 'warn');
    assert.ok(warn.alertTint);

    const overload = getSkyTheme(12, { compactionRatio: 0.9, overflow: true });
    assert.equal(overload.alertLevel, 'overload');
    assert.ok(overload.alertTint);
  });

  it('classifies tool calls into 6 distinct 8x8 pixel grids', () => {
    const cases = [
      ['read_file', 'scroll'],
      ['run_command', 'anvil'],
      ['edit_file', 'hammer'],
      ['grep_search', 'lens'],
      ['invoke_subagent', 'horn'],
      ['custom_unknown_tool', 'gear'],
    ];

    for (const [toolName, expectedKind] of cases) {
      const badge = classifyToolBadge(toolName);
      assert.equal(badge.kind, expectedKind);
      assert.equal(badge.grid.length, 8);
      for (const row of badge.grid) {
        assert.equal(row.length, 8);
      }
    }
  });

  it('lays out 4 camp facilities inside bounds without horizontal overlap at 720px and 1440px', () => {
    assert.equal(STAGE_HEIGHT, 280);

    for (const width of [720, 1440]) {
      const layout = computeCampPropsLayout(width, STAGE_HEIGHT);
      assert.equal(layout.props.length, 4);

      for (const prop of layout.props) {
        assert.ok(prop.x >= 8, `${prop.id} x=${prop.x} out of left bound`);
        assert.ok(prop.x + prop.w <= width - 8, `${prop.id} right=${prop.x + prop.w} out of right bound`);
      }

      const ordered = [layout.tent, layout.board, layout.campfire, layout.obelisk];
      for (let i = 0; i < ordered.length - 1; i++) {
        const a = ordered[i];
        const b = ordered[i + 1];
        assert.ok(
          a.x + a.w <= b.x,
          `Expected ${a.id} (right=${a.x + a.w}) strictly left of ${b.id} (left=${b.x}) at width=${width}`,
        );
      }
    }
  });
});
