import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_COMPACTION_THRESHOLD,
  DEFAULT_CONTEXT_WINDOW,
  LARGE_CONTEXT_WINDOW,
  computeCacheHeat,
  computeMetrics1C,
  createTranscriptState,
  deriveActivePhase,
  getModelContextWindow,
  getModelFamily,
  parseTranscriptIncremental,
  readFullStepByLine,
  readStepOutput,
} from '../core/transcript-parser.mjs';
import { createWatcher } from '../core/watcher.mjs';

const tempRoots = [];

function createTempDir(prefix = 'agy-transcript-1c-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempRoots) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('transcript-parser.mjs incremental parsing, UTF-8 boundary, reset, and rewind', () => {
  it('holds byteOffset at prior 0x0A when multi-byte Traditional Chinese UTF-8 is split mid-character', () => {
    const dir = createTempDir();
    const transcriptPath = path.join(dir, 'transcript.jsonl');

    const line0 = Buffer.from(
      `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '啟動任務' })}\n`,
      'utf8',
    );
    const line1Full = Buffer.from(
      `${JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: '繁體中文測試' })}\n`,
      'utf8',
    );

    // Find byte offset of '繁' (0xE7 0xB9 0x81) inside line1Full and split right after 1 byte
    const fanBytes = Buffer.from('繁', 'utf8');
    const fanIndex = line1Full.indexOf(fanBytes);
    assert.ok(fanIndex > 0);
    const partialChunk = line1Full.subarray(0, fanIndex + 1);
    const restChunk = line1Full.subarray(fanIndex + 1);

    fs.writeFileSync(transcriptPath, line0);
    const state = createTranscriptState();

    const r1 = parseTranscriptIncremental(transcriptPath, state);
    assert.equal(r1.exists, true);
    assert.equal(r1.appendedLines, 1);
    assert.equal(state.byteOffset, line0.length);
    assert.equal(state.activeSteps.length, 1);
    assert.equal(state.activeSteps[0].content, '啟動任務');

    // Append partial UTF-8 character without newline
    fs.appendFileSync(transcriptPath, partialChunk);
    const r2 = parseTranscriptIncremental(transcriptPath, state);
    assert.equal(r2.appendedLines, 0);
    assert.equal(state.byteOffset, line0.length);
    assert.equal(state.lineCount, 1);
    assert.equal(state.activeSteps.length, 1);
    assert.equal(state.parseErrors, 0);

    // Append remaining UTF-8 bytes + trailing newline
    fs.appendFileSync(transcriptPath, restChunk);
    const r3 = parseTranscriptIncremental(transcriptPath, state);
    assert.equal(r3.appendedLines, 1);
    assert.equal(state.byteOffset, line0.length + line1Full.length);
    assert.equal(state.lineCount, 2);
    assert.equal(state.activeSteps.length, 2);
    assert.equal(state.activeSteps[1].content, '繁體中文測試');
    assert.equal(state.activeSteps[1].content.includes('\uFFFD'), false);
    assert.equal(state.parseErrors, 0);
  });

  it('resets state on file shrink/truncation and on ino rotation', () => {
    const dir = createTempDir();
    const transcriptPath = path.join(dir, 'transcript.jsonl');

    const initialLines = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'A'.repeat(120) }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 50, output_tokens: 20 }),
      JSON.stringify({ step_index: 2, type: 'USER_INPUT', content: 'B'.repeat(120) }),
    ].join('\n') + '\n';

    fs.writeFileSync(transcriptPath, initialLines, 'utf8');
    const state = createTranscriptState();
    parseTranscriptIncremental(transcriptPath, state);
    assert.equal(state.lineCount, 3);
    assert.equal(state.activeSteps.length, 3);
    const firstIno = state.ino;

    // 1. Shrink / truncation reset
    const shrunk = `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'after-shrink' })}\n`;
    fs.writeFileSync(transcriptPath, shrunk, 'utf8');
    const afterShrink = parseTranscriptIncremental(transcriptPath, state);
    assert.equal(afterShrink.appendedLines, 1);
    assert.equal(state.lineCount, 1);
    assert.equal(state.rawSteps.length, 1);
    assert.equal(state.activeSteps.length, 1);
    assert.equal(state.activeSteps[0].content, 'after-shrink');

    // 2. File rotation (ino change) even when new file is LARGER than previous byteOffset
    const rotatedTmp = path.join(dir, 'transcript.rotated.jsonl');
    const rotatedContent = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'rotated-0-' + 'X'.repeat(200) }),
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'rotated-1-' + 'Y'.repeat(200) }),
    ].join('\n') + '\n';
    fs.writeFileSync(rotatedTmp, rotatedContent, 'utf8');
    const rotatedStat = fs.statSync(rotatedTmp);
    // Keep a distinct file alive on Windows if needed so NTFS allocates a fresh File ID
    assert.notEqual(rotatedStat.ino, firstIno);
    fs.renameSync(rotatedTmp, transcriptPath);
    assert.equal(fs.statSync(transcriptPath).ino, rotatedStat.ino);

    const afterRotate = parseTranscriptIncremental(transcriptPath, state);
    assert.equal(afterRotate.appendedLines, 2);
    assert.equal(state.ino, rotatedStat.ino);
    assert.equal(state.lineCount, 2);
    assert.equal(state.rawSteps.length, 2);
    assert.equal(state.activeSteps.length, 2);
    assert.equal(state.activeSteps[0].content.startsWith('rotated-0-'), true);
    assert.equal(state.activeSteps[1].content.startsWith('rotated-1-'), true);
  });

  it('folds rewinds accurately (rewindCount === 2) and computes 1C metrics only on activeSteps', () => {
    const dir = createTempDir();
    const transcriptPath = path.join(dir, 'transcript.jsonl');

    const nowIso = '2026-12-09T12:00:00.000Z';
    const rawLines = [
      // Initial branch: steps 0..4
      { step_index: 0, type: 'USER_INPUT', content: 'start', created_at: nowIso },
      { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300, created_at: nowIso },
      { step_index: 2, type: 'USER_INPUT', content: 'branch-1-prompt', created_at: nowIso },
      { step_index: 3, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 80_000, cache_read_tokens: 10_000, output_tokens: 500, created_at: nowIso },
      { step_index: 4, type: 'GENERIC', content: 'aborted-1', created_at: nowIso },
      // Rewind #1 back to step_index 2
      { step_index: 2, type: 'USER_INPUT', content: 'branch-2-prompt', created_at: nowIso },
      { step_index: 3, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 50_000, cache_read_tokens: 10_000, output_tokens: 400, created_at: nowIso },
      // Rewind #2 back to step_index 2
      { step_index: 2, type: 'USER_INPUT', content: 'final-prompt', created_at: nowIso },
      { step_index: 3, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 2000, cache_read_tokens: 8000, output_tokens: 500, created_at: nowIso },
      { step_index: 4, type: 'GENERIC', content: 'final-done', created_at: nowIso },
    ];

    fs.writeFileSync(
      transcriptPath,
      rawLines.map((obj) => JSON.stringify(obj)).join('\n') + '\n',
      'utf8',
    );

    const state = createTranscriptState();
    parseTranscriptIncremental(transcriptPath, state);

    assert.equal(state.rewindCount, 2);
    assert.equal(state.rawSteps.length, 10);
    assert.equal(state.activeSteps.length, 5);
    assert.deepEqual(
      state.activeSteps.map((s) => s.step_index),
      [0, 1, 2, 3, 4],
    );
    assert.equal(state.activeSteps[2].content, 'final-prompt');
    assert.equal(state.activeSteps[3].lineNumber, 8);
    assert.equal(state.activeSteps[4].content, 'final-done');

    const metrics = computeMetrics1C(state.activeSteps, Date.parse(nowIso) + 60_000);
    assert.equal(metrics.uncachedInputTokens, 2000);
    assert.equal(metrics.cacheReadTokens, 8000);
    assert.equal(metrics.outputTokens, 500);
    assert.equal(metrics.promptTokens, 10_000);
    assert.equal(metrics.currentContextTokens, 10_500);
    assert.equal(metrics.cacheHitRatio, 0.8);
    assert.equal(metrics.series.length, 2);
    assert.equal(metrics.series[1].lineNumber, 8);
  });
});

describe('transcript_full.jsonl 64KB+ streaming & steps/<lineNumber>/output.txt', () => {
  it('streams lines > 64KB accurately by 0-based lineNumber and checks lineNumber before step_index on output.txt', () => {
    const dir = createTempDir();
    const convDir = path.join(dir, 'conv-rewound');
    const logsDir = path.join(convDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });

    const fullPath = path.join(logsDir, 'transcript_full.jsonl');
    const hugePayload = '繁'.repeat(26_000); // 78,000 UTF-8 bytes > 64KB chunk!
    assert.ok(Buffer.byteLength(hugePayload, 'utf8') > 65_536);

    const lines = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'line-0-small' }),
      JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: hugePayload }),
      JSON.stringify({ step_index: 2, type: 'GENERIC', content: 'after-64kb-line' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'rewound-line-3' }),
    ];
    fs.writeFileSync(fullPath, lines.join('\n') + '\n', 'utf8');

    const r0 = readFullStepByLine(fullPath, 0, 0);
    assert.equal(r0.ok, true);
    assert.equal(r0.lineNumber, 0);
    assert.equal(r0.step.content, 'line-0-small');

    const r1 = readFullStepByLine(fullPath, 1, 1);
    assert.equal(r1.ok, true);
    assert.equal(r1.lineNumber, 1);
    assert.equal(r1.step.content, hugePayload);

    const r2 = readFullStepByLine(fullPath, 2, 2);
    assert.equal(r2.ok, true);
    assert.equal(r2.step.content, 'after-64kb-line');

    const rMissingLine = readFullStepByLine(fullPath, 10);
    assert.deepEqual(rMissingLine, { ok: false, error: 'LINE_NOT_FOUND', lineNumber: 10 });

    const rMismatch = readFullStepByLine(fullPath, 3, 99);
    assert.deepEqual(rMismatch, {
      ok: false,
      error: 'STEP_INDEX_MISMATCH',
      lineNumber: 3,
      expectedStepIndex: 99,
      actualStepIndex: 2,
    });

    // Rewound step output: lineNumber 3 has step_index 2 -> steps/3/output.txt takes precedence over steps/2/output.txt
    const step2Dir = path.join(convDir, '.system_generated', 'steps', '2');
    const step3Dir = path.join(convDir, '.system_generated', 'steps', '3');
    fs.mkdirSync(step2Dir, { recursive: true });
    fs.mkdirSync(step3Dir, { recursive: true });
    fs.writeFileSync(path.join(step2Dir, 'output.txt'), 'old-rewound-output', 'utf8');
    fs.writeFileSync(path.join(step3Dir, 'output.txt'), 'active-line3-output', 'utf8');

    const out3 = readStepOutput(convDir, 3, 2);
    assert.deepEqual(out3, {
      available: true,
      stepDir: 'steps/3',
      content: 'active-line3-output',
    });

    // Fallback to steps/<step_index>/output.txt when steps/<lineNumber>/output.txt does not exist
    const out4 = readStepOutput(convDir, 4, 2);
    assert.deepEqual(out4, {
      available: true,
      stepDir: 'steps/2',
      content: 'old-rewound-output',
    });
  });
});

describe('1C formulas, model windows, cache heat tiers, and CHECKPOINT median threshold', () => {
  it('computes model windows and families accurately', () => {
    assert.equal(getModelContextWindow('gemini-4-neon-high'), DEFAULT_CONTEXT_WINDOW);
    assert.equal(getModelContextWindow('MODEL_PLACEHOLDER_M532'), DEFAULT_CONTEXT_WINDOW);
    assert.equal(getModelContextWindow('claude-opus-5-5-medium'), DEFAULT_CONTEXT_WINDOW);
    assert.equal(getModelContextWindow('gemini-4-pro-1m'), LARGE_CONTEXT_WINDOW);
    assert.equal(getModelContextWindow('claude-sonnet-1000k'), LARGE_CONTEXT_WINDOW);

    assert.equal(getModelFamily('gemini-4-neon-high'), 'gemini');
    assert.equal(getModelFamily('MODEL_PLACEHOLDER_M532'), 'gemini');
    assert.equal(getModelFamily('claude-opus-5-5-medium'), 'claude');
    assert.equal(getModelFamily('gpt-5'), 'openai');
    assert.equal(getModelFamily('o3-pro'), 'openai');
  });

  it('computes cache heat tiers across null, gemini, claude, and openai windows', () => {
    assert.deepEqual(computeCacheHeat(null), {
      family: 'gemini',
      tier: 'cold',
      ageSeconds: null,
      warmRemainingSeconds: 0,
      coolingRemainingSeconds: 0,
      ttlSeconds: 1800,
      cacheHitRatio: 0,
    });

    const t0 = Date.parse('2026-12-09T12:00:00.000Z');
    const mkStep = (model) => ({
      model,
      created_at: '2026-12-09T12:00:00.000Z',
      input_tokens: 200,
      cache_read_tokens: 800,
    });

    // Gemini: 5m warm (300s), 30m cooling (1800s)
    const gWarm = computeCacheHeat(mkStep('gemini-4-neon-high'), t0 + 120_000);
    assert.equal(gWarm.family, 'gemini');
    assert.equal(gWarm.tier, 'warm');
    assert.equal(gWarm.ageSeconds, 120);
    assert.equal(gWarm.warmRemainingSeconds, 180);
    assert.equal(gWarm.coolingRemainingSeconds, 1680);
    assert.equal(gWarm.ttlSeconds, 1800);
    assert.equal(gWarm.cacheHitRatio, 0.8);

    const gCooling = computeCacheHeat(mkStep('gemini-4-neon-high'), t0 + 600_000);
    assert.equal(gCooling.tier, 'cooling');
    assert.equal(gCooling.warmRemainingSeconds, 0);
    assert.equal(gCooling.coolingRemainingSeconds, 1200);

    const gCold = computeCacheHeat(mkStep('gemini-4-neon-high'), t0 + 1_900_000);
    assert.equal(gCold.tier, 'cold');
    assert.equal(gCold.coolingRemainingSeconds, 0);

    // Claude: 5m warm (300s), 5m cooling (300s -> no intermediate cooling after 300s)
    const cWarm = computeCacheHeat(mkStep('claude-opus-5-5-medium'), t0 + 250_000);
    assert.equal(cWarm.family, 'claude');
    assert.equal(cWarm.tier, 'warm');
    assert.equal(cWarm.ttlSeconds, 300);

    const cCold = computeCacheHeat(mkStep('claude-opus-5-5-medium'), t0 + 301_000);
    assert.equal(cCold.tier, 'cold');
    assert.equal(cCold.coolingRemainingSeconds, 0);

    // OpenAI: 5m warm (300s), 10m cooling (600s)
    const oCooling = computeCacheHeat(mkStep('gpt-5'), t0 + 450_000);
    assert.equal(oCooling.family, 'openai');
    assert.equal(oCooling.tier, 'cooling');
    assert.equal(oCooling.ttlSeconds, 600);
    assert.equal(oCooling.coolingRemainingSeconds, 150);

    const oCold = computeCacheHeat(mkStep('gpt-5'), t0 + 650_000);
    assert.equal(oCold.tier, 'cold');
  });

  it('computes CHECKPOINT default 475_000, odd/even medians, and estimatedStepsRemaining', () => {
    const nowMs = Date.parse('2026-12-09T12:05:00.000Z');
    const createdAt = '2026-12-09T12:04:00.000Z';

    // No checkpoints -> default 475,000; 2 steps with +10,000 delta
    const noCpSteps = [
      { step_index: 0, lineNumber: 0, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 100_000, cache_read_tokens: 295_000, output_tokens: 5_000, created_at: createdAt },
      { step_index: 1, lineNumber: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 10_000, cache_read_tokens: 395_000, output_tokens: 5_000, created_at: createdAt },
    ];
    const mDefault = computeMetrics1C(noCpSteps, nowMs);
    assert.equal(mDefault.compactionThreshold, DEFAULT_COMPACTION_THRESHOLD);
    assert.equal(mDefault.currentContextTokens, 410_000);
    assert.equal(mDefault.estimatedStepsRemaining, 6); // floor((475000 - 410000) / 10000) = 6

    // Multiple checkpoints (4 peaks: 400k, 480k, 420k, 440k -> sorted [400k, 420k, 440k, 480k] -> median 430k)
    const multiCpSteps = [
      { step_index: 0, lineNumber: 0, type: 'PLANNER_RESPONSE', model: 'gemini-4-pro-1m', input_tokens: 400_000, cache_read_tokens: 0, output_tokens: 0, created_at: createdAt },
      { step_index: 1, lineNumber: 1, type: 'CHECKPOINT', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
      { step_index: 2, lineNumber: 2, type: 'PLANNER_RESPONSE', model: 'gemini-4-pro-1m', input_tokens: 480_000, cache_read_tokens: 0, output_tokens: 0, created_at: createdAt },
      { step_index: 3, lineNumber: 3, type: 'CHECKPOINT', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
      { step_index: 4, lineNumber: 4, type: 'PLANNER_RESPONSE', model: 'gemini-4-pro-1m', input_tokens: 420_000, cache_read_tokens: 0, output_tokens: 0, created_at: createdAt },
      { step_index: 5, lineNumber: 5, type: 'CHECKPOINT', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
      { step_index: 6, lineNumber: 6, type: 'PLANNER_RESPONSE', model: 'gemini-4-pro-1m', input_tokens: 440_000, cache_read_tokens: 0, output_tokens: 0, created_at: createdAt },
      { step_index: 7, lineNumber: 7, type: 'CHECKPOINT', input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
      { step_index: 8, lineNumber: 8, type: 'PLANNER_RESPONSE', model: 'gemini-4-pro-1m', input_tokens: 200_000, cache_read_tokens: 180_000, output_tokens: 10_000, created_at: createdAt },
    ];
    const mMedian = computeMetrics1C(multiCpSteps, nowMs);
    assert.deepEqual(mMedian.checkpointPeaks, [400_000, 480_000, 420_000, 440_000]);
    assert.equal(mMedian.compactionThreshold, 430_000);
    assert.equal(mMedian.contextWindowTokens, 1_000_000);
    assert.equal(mMedian.currentContextTokens, 390_000);
    assert.equal(mMedian.compactionAlert, true); // 390k / 430k = 0.9069 >= 0.90
    assert.equal(mMedian.estimatedStepsRemaining, null); // Only 1 planner step after latest checkpoint
  });
});

describe('watcher.mjs DB-WAL & conversation polling', () => {
  it('emits db_changed when .db-wal (mtimeMs, size) changes on pollOnce()', () => {
    const geminiRoot = createTempDir('agy-watcher-');
    const flavorDir = path.join(geminiRoot, 'antigravity');
    const convId = 'watch-conv-1';
    const sysDir = path.join(flavorDir, 'brain', convId, '.system_generated');
    fs.mkdirSync(path.join(sysDir, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(sysDir, 'messages'), { recursive: true });
    fs.mkdirSync(path.join(sysDir, 'subagents'), { recursive: true });

    const dbPath = path.join(flavorDir, 'conversation_summaries.db');
    const walPath = path.join(flavorDir, 'conversation_summaries.db-wal');
    const transcriptPath = path.join(sysDir, 'logs', 'transcript.jsonl');
    fs.writeFileSync(dbPath, Buffer.from('SQLite format 3\0'));
    fs.writeFileSync(walPath, Buffer.from([1, 2, 3, 4]));
    fs.writeFileSync(transcriptPath, '{"step_index":0}\n', 'utf8');

    const received = [];
    const watcher = createWatcher({
      geminiRoot,
      watchedConversation: { flavor: 'antigravity', conversationId: convId },
      onChange: (ev) => received.push(ev),
    });

    // Baseline poll initializes signatures without emitting changes
    const baseline = watcher.pollOnce();
    assert.equal(baseline.length, 0);
    assert.equal(received.length, 0);

    // Modify .db-wal size and mtime
    fs.appendFileSync(walPath, Buffer.from([5, 6, 7, 8, 9]));
    const nowSec = Date.now() / 1000 + 2;
    fs.utimesSync(walPath, nowSec, nowSec);

    const events1 = watcher.pollOnce();
    assert.equal(events1.length, 1);
    assert.equal(events1[0].type, 'db_changed');
    assert.equal(events1[0].flavor, 'antigravity');
    assert.equal(received.length, 1);

    // Append transcript & touch messages/read.json
    fs.appendFileSync(transcriptPath, '{"step_index":1}\n', 'utf8');
    fs.writeFileSync(path.join(sysDir, 'messages', 'read.json'), '{}', 'utf8');
    const events2 = watcher.pollOnce();
    const types2 = events2.map((e) => e.type).sort();
    assert.deepEqual(types2, ['messages_changed', 'transcript_changed']);

    watcher.stop();
  });
});

describe('deriveActivePhase active stage & progress derivation', () => {
  it('returns idle for empty input and awaiting for USER_INPUT', () => {
    const idle = deriveActivePhase([]);
    assert.equal(idle.phaseId, 'idle');
    assert.equal(idle.labelZh, '營地待機');
    assert.equal(idle.isError, false);

    const awaiting = deriveActivePhase([
      { step_index: 0, lineNumber: 0, type: 'USER_INPUT', content: 'hi', created_at: '2026-12-10T10:00:00Z' },
    ]);
    assert.equal(awaiting.phaseId, 'awaiting');
    assert.equal(awaiting.labelZh, '接收指令');
    assert.equal(awaiting.badgeColor, 'cyan');
  });

  it('extracts latest focus, update_steps progress, and classifies tool phases accurately', () => {
    const steps = [
      {
        step_index: 0,
        lineNumber: 0,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          { name: 'update_focus', args: { focus: 'Inspecting parser seams' } },
          {
            name: 'update_steps',
            args: {
              steps: [
                { title: 'Step A', status: 'done' },
                { title: 'Step B', status: 'in_progress' },
                { title: 'Step C', status: 'pending' },
              ],
            },
          },
          { name: 'edit_file', args: { Path: 'a.mjs' } },
        ],
      },
    ];
    const build = deriveActivePhase(steps);
    assert.equal(build.phaseId, 'build');
    assert.equal(build.labelZh, '鍛造實作');
    assert.equal(build.toolName, 'edit_file');
    assert.equal(build.focus, 'Inspecting parser seams');
    assert.equal(build.activeStepTitle, 'Step B');
    assert.equal(build.stepsDone, 1);
    assert.equal(build.stepsTotal, 3);

    const verify = deriveActivePhase([
      ...steps,
      { step_index: 1, lineNumber: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: {} }] },
    ]);
    assert.equal(verify.phaseId, 'verify');
    assert.equal(verify.focus, 'Inspecting parser seams');

    const delegate = deriveActivePhase([
      ...steps,
      { step_index: 2, lineNumber: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'invoke_subagent', args: {} }] },
    ]);
    assert.equal(delegate.phaseId, 'delegate');

    const err = deriveActivePhase([
      ...steps,
      { step_index: 3, lineNumber: 3, type: 'ERROR_MESSAGE', error: 'boom' },
    ]);
    assert.equal(err.phaseId, 'error');
    assert.equal(err.isError, true);

    const respond = deriveActivePhase([
      ...steps,
      { step_index: 4, lineNumber: 4, type: 'PLANNER_RESPONSE', content: 'done' },
    ]);
    assert.equal(respond.phaseId, 'respond');
    assert.equal(respond.toolName, null);
  });
});
