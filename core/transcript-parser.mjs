import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONTEXT_WINDOW = 512_000;
export const LARGE_CONTEXT_WINDOW = 1_000_000;
export const DEFAULT_COMPACTION_THRESHOLD = 475_000;
export const READ_CHUNK_BYTES = 65_536;

const CACHE_WINDOWS_SECONDS = Object.freeze({
  gemini: Object.freeze({ warmSeconds: 300, coolingSeconds: 1800 }),
  claude: Object.freeze({ warmSeconds: 300, coolingSeconds: 300 }),
  openai: Object.freeze({ warmSeconds: 300, coolingSeconds: 600 }),
});

export function getModelContextWindow(model) {
  return /(\b1m\b|-1m\b|1000k)/i.test(String(model || ''))
    ? LARGE_CONTEXT_WINDOW
    : DEFAULT_CONTEXT_WINDOW;
}

export function getModelFamily(model) {
  const normalized = String(model || '').trim();
  if (/^claude/i.test(normalized)) return 'claude';
  if (/^(gpt|o1|o3|o4|openai)/i.test(normalized)) return 'openai';
  return 'gemini';
}

function parseTimestampMs(raw) {
  if (!raw || typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (!trimmed || /^0001-01-01/.test(trimmed)) return NaN;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : NaN;
}

export function computeCacheHeat(lastPlannerStep, nowMs = Date.now()) {
  const family = getModelFamily(lastPlannerStep?.model);
  const { warmSeconds, coolingSeconds } = CACHE_WINDOWS_SECONDS[family];

  if (!lastPlannerStep || typeof lastPlannerStep !== 'object') {
    return {
      family,
      tier: 'cold',
      ageSeconds: null,
      warmRemainingSeconds: 0,
      coolingRemainingSeconds: 0,
      ttlSeconds: coolingSeconds,
      cacheHitRatio: 0,
    };
  }

  const uncachedInputTokens = Number(lastPlannerStep.input_tokens) || 0;
  const cacheReadTokens = Number(lastPlannerStep.cache_read_tokens) || 0;
  const promptTokens = uncachedInputTokens + cacheReadTokens;
  const createdMs = parseTimestampMs(lastPlannerStep.created_at);

  if (!Number.isFinite(createdMs) || promptTokens <= 0) {
    return {
      family,
      tier: 'cold',
      ageSeconds: null,
      warmRemainingSeconds: 0,
      coolingRemainingSeconds: 0,
      ttlSeconds: coolingSeconds,
      cacheHitRatio: 0,
    };
  }

  const ageSeconds = Math.max(0, (nowMs - createdMs) / 1000);
  const warmRemainingSeconds = Math.max(0, warmSeconds - ageSeconds);
  const coolingRemainingSeconds = Math.max(0, coolingSeconds - ageSeconds);

  let tier = 'cold';
  if (ageSeconds <= warmSeconds) {
    tier = 'warm';
  } else if (ageSeconds <= coolingSeconds) {
    tier = 'cooling';
  }

  return {
    family,
    tier,
    ageSeconds,
    warmRemainingSeconds,
    coolingRemainingSeconds,
    ttlSeconds: coolingSeconds,
    cacheHitRatio: cacheReadTokens / promptTokens,
  };
}

export function createTranscriptState() {
  return {
    ino: null,
    size: 0,
    byteOffset: 0,
    lineCount: 0,
    rawSteps: [],
    activeSteps: [],
    rewindCount: 0,
    parseErrors: 0,
  };
}

function resetTranscriptState(state) {
  state.ino = null;
  state.size = 0;
  state.byteOffset = 0;
  state.lineCount = 0;
  state.rawSteps = [];
  state.activeSteps = [];
  state.rewindCount = 0;
  state.parseErrors = 0;
}

function lastNumericStepIndex(activeSteps) {
  for (let i = activeSteps.length - 1; i >= 0; i--) {
    if (typeof activeSteps[i].step_index === 'number') {
      return activeSteps[i].step_index;
    }
  }
  return null;
}

export function parseTranscriptIncremental(transcriptPath, state = createTranscriptState()) {
  let stat;
  try {
    stat = fs.statSync(transcriptPath);
  } catch {
    resetTranscriptState(state);
    return {
      exists: false,
      appendedLines: 0,
      newSteps: [],
      ...state,
    };
  }

  if (!stat.isFile()) {
    resetTranscriptState(state);
    return {
      exists: false,
      appendedLines: 0,
      newSteps: [],
      ...state,
    };
  }

  if ((state.ino !== null && stat.ino !== state.ino) || stat.size < state.byteOffset) {
    resetTranscriptState(state);
  }

  state.ino = stat.ino;
  state.size = stat.size;

  const newSteps = [];
  let appendedLines = 0;

  if (stat.size > state.byteOffset) {
    const toRead = stat.size - state.byteOffset;
    const buf = Buffer.allocUnsafe(toRead);
    let bytesRead = 0;
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      while (bytesRead < toRead) {
        const n = fs.readSync(fd, buf, bytesRead, toRead - bytesRead, state.byteOffset + bytesRead);
        if (n <= 0) break;
        bytesRead += n;
      }
    } finally {
      fs.closeSync(fd);
    }

    const actualBuf = bytesRead === toRead ? buf : buf.subarray(0, bytesRead);
    const lastNewline = actualBuf.lastIndexOf(0x0a);

    if (lastNewline !== -1) {
      const completeBuf = actualBuf.subarray(0, lastNewline + 1);
      state.byteOffset += lastNewline + 1;

      const text = completeBuf.toString('utf8').replace(/\r?\n$/, '');
      const lines = text.split(/\r?\n/);
      appendedLines = lines.length;

      for (const line of lines) {
        const lineNumber = state.lineCount++;
        let step;
        try {
          step = JSON.parse(line);
        } catch {
          state.parseErrors++;
          continue;
        }

        if (!step || typeof step !== 'object') {
          state.parseErrors++;
          continue;
        }

        const annotated = {
          ...step,
          lineNumber,
          hasFullVersion: Array.isArray(step.truncated_fields) && step.truncated_fields.length > 0,
        };

        state.rawSteps.push(annotated);
        newSteps.push(annotated);

        if (typeof step.step_index === 'number' && state.activeSteps.length > 0) {
          const prevIdx = lastNumericStepIndex(state.activeSteps);
          if (prevIdx !== null && step.step_index <= prevIdx) {
            state.rewindCount++;
            while (state.activeSteps.length > 0) {
              const tail = state.activeSteps[state.activeSteps.length - 1];
              if (typeof tail.step_index === 'number' && tail.step_index >= step.step_index) {
                state.activeSteps.pop();
              } else {
                break;
              }
            }
          }
        }

        state.activeSteps.push(annotated);
      }
    }
  }

  return {
    exists: true,
    appendedLines,
    newSteps,
    ...state,
  };
}

function computeMedian(values) {
  if (!values.length) return DEFAULT_COMPACTION_THRESHOLD;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeMetrics1C(activeSteps, nowMs = Date.now()) {
  const steps = Array.isArray(activeSteps) ? activeSteps : [];
  const series = [];
  const checkpointPeaks = [];
  let runningPeak = 0;
  let lastPlannerStep = null;
  let plannerStepsAfterCheckpoint = [];

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;

    if (step.type === 'PLANNER_RESPONSE') {
      const uncachedInputTokens = Number(step.input_tokens) || 0;
      const cacheReadTokens = Number(step.cache_read_tokens) || 0;
      const outputTokens = Number(step.output_tokens) || 0;
      const promptTokens = uncachedInputTokens + cacheReadTokens;
      const currentContextTokens = promptTokens + outputTokens;

      if (currentContextTokens > runningPeak) {
        runningPeak = currentContextTokens;
      }

      lastPlannerStep = step;
      plannerStepsAfterCheckpoint.push({ currentContextTokens });

      series.push({
        stepIndex: step.step_index ?? null,
        lineNumber: step.lineNumber ?? null,
        type: step.type,
        model: step.model ?? null,
        uncachedInputTokens,
        cacheReadTokens,
        outputTokens,
        promptTokens,
        currentContextTokens,
        isCheckpoint: false,
      });
    } else if (step.type === 'CHECKPOINT') {
      const uncachedInputTokens = Number(step.input_tokens) || 0;
      const cacheReadTokens = Number(step.cache_read_tokens) || 0;
      const outputTokens = Number(step.output_tokens) || 0;
      const promptTokens = uncachedInputTokens + cacheReadTokens;
      const currentContextTokens = promptTokens + outputTokens;

      if (runningPeak > 0) {
        checkpointPeaks.push(runningPeak);
      } else if (currentContextTokens > 0) {
        checkpointPeaks.push(currentContextTokens);
      }

      runningPeak = 0;
      plannerStepsAfterCheckpoint = [];

      series.push({
        stepIndex: step.step_index ?? null,
        lineNumber: step.lineNumber ?? null,
        type: step.type,
        model: step.model ?? null,
        uncachedInputTokens,
        cacheReadTokens,
        outputTokens,
        promptTokens,
        currentContextTokens,
        isCheckpoint: true,
      });
    }
  }

  const compactionThreshold = computeMedian(checkpointPeaks);

  const uncachedInputTokens = lastPlannerStep ? (Number(lastPlannerStep.input_tokens) || 0) : 0;
  const cacheReadTokens = lastPlannerStep ? (Number(lastPlannerStep.cache_read_tokens) || 0) : 0;
  const outputTokens = lastPlannerStep ? (Number(lastPlannerStep.output_tokens) || 0) : 0;
  const promptTokens = uncachedInputTokens + cacheReadTokens;
  const currentContextTokens = promptTokens + outputTokens;
  const cacheHitRatio = promptTokens > 0 ? cacheReadTokens / promptTokens : 0;
  const model = lastPlannerStep?.model ?? null;
  const contextWindowTokens = getModelContextWindow(model);
  const windowRatio = contextWindowTokens > 0 ? currentContextTokens / contextWindowTokens : 0;
  const compactionRatio = compactionThreshold > 0 ? currentContextTokens / compactionThreshold : 0;
  const overflow = currentContextTokens > contextWindowTokens;
  const compactionAlert = compactionRatio >= 0.90;

  let estimatedStepsRemaining = null;
  if (currentContextTokens >= compactionThreshold) {
    estimatedStepsRemaining = 0;
  } else if (plannerStepsAfterCheckpoint.length >= 2) {
    const positiveDeltas = [];
    for (let i = 1; i < plannerStepsAfterCheckpoint.length; i++) {
      const d =
        plannerStepsAfterCheckpoint[i].currentContextTokens -
        plannerStepsAfterCheckpoint[i - 1].currentContextTokens;
      if (d > 0) positiveDeltas.push(d);
    }
    if (positiveDeltas.length > 0) {
      const avgDelta = positiveDeltas.reduce((acc, val) => acc + val, 0) / positiveDeltas.length;
      if (avgDelta > 0) {
        estimatedStepsRemaining = Math.max(
          0,
          Math.floor((compactionThreshold - currentContextTokens) / avgDelta),
        );
      }
    }
  }

  const cacheHeat = computeCacheHeat(lastPlannerStep, nowMs);

  return {
    model,
    contextWindowTokens,
    uncachedInputTokens,
    cacheReadTokens,
    outputTokens,
    promptTokens,
    currentContextTokens,
    cacheHitRatio,
    windowRatio,
    compactionThreshold,
    compactionRatio,
    overflow,
    compactionAlert,
    estimatedStepsRemaining,
    checkpointPeaks,
    cacheHeat,
    series,
  };
}

export function readFullStepByLine(transcriptFullPath, targetLineNumber, expectedStepIndex) {
  if (!Number.isInteger(targetLineNumber) || targetLineNumber < 0) {
    return { ok: false, error: 'INVALID_LINE_NUMBER' };
  }

  let stat;
  try {
    stat = fs.statSync(transcriptFullPath);
  } catch {
    return { ok: false, error: 'NOT_FOUND' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  let currentLine = 0;
  const targetChunks = [];
  let foundTargetEnd = false;
  const chunkBuf = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  const fd = fs.openSync(transcriptFullPath, 'r');

  try {
    while (!foundTargetEnd) {
      const bytesRead = fs.readSync(fd, chunkBuf, 0, READ_CHUNK_BYTES, null);
      if (bytesRead <= 0) break;
      const view = chunkBuf.subarray(0, bytesRead);
      let pos = 0;

      while (pos < bytesRead) {
        if (currentLine === targetLineNumber) {
          const nl = view.indexOf(0x0a, pos);
          if (nl === -1) {
            targetChunks.push(Buffer.from(view.subarray(pos)));
            pos = bytesRead;
          } else {
            if (nl > pos) {
              targetChunks.push(Buffer.from(view.subarray(pos, nl)));
            }
            foundTargetEnd = true;
            pos = bytesRead;
            break;
          }
        } else {
          const nl = view.indexOf(0x0a, pos);
          if (nl === -1) {
            pos = bytesRead;
          } else {
            currentLine++;
            pos = nl + 1;
          }
        }
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  if (currentLine < targetLineNumber || (!foundTargetEnd && targetChunks.length === 0)) {
    return { ok: false, error: 'LINE_NOT_FOUND', lineNumber: targetLineNumber };
  }

  const lineBuf = targetChunks.length === 1 ? targetChunks[0] : Buffer.concat(targetChunks);
  const lineStr = lineBuf.toString('utf8').replace(/\r$/, '');

  let parsed;
  try {
    parsed = JSON.parse(lineStr);
  } catch {
    return { ok: false, error: 'PARSE_ERROR', lineNumber: targetLineNumber };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'PARSE_ERROR', lineNumber: targetLineNumber };
  }

  if (
    expectedStepIndex !== undefined &&
    expectedStepIndex !== null &&
    parsed.step_index !== expectedStepIndex
  ) {
    return {
      ok: false,
      error: 'STEP_INDEX_MISMATCH',
      lineNumber: targetLineNumber,
      expectedStepIndex,
      actualStepIndex: parsed.step_index,
    };
  }

  return {
    ok: true,
    lineNumber: targetLineNumber,
    step: parsed,
  };
}

export function readStepOutput(convDir, lineNumber, fallbackStepIndex) {
  if (!convDir || typeof convDir !== 'string') {
    return { available: false };
  }

  const candidates = [];
  if (Number.isInteger(lineNumber) && lineNumber >= 0) {
    candidates.push(lineNumber);
  } else {
    return { available: false };
  }

  if (
    Number.isInteger(fallbackStepIndex) &&
    fallbackStepIndex >= 0 &&
    fallbackStepIndex !== lineNumber
  ) {
    candidates.push(fallbackStepIndex);
  }

  for (const idx of candidates) {
    const outPath = path.join(convDir, '.system_generated', 'steps', String(idx), 'output.txt');
    try {
      const stat = fs.statSync(outPath);
      if (stat.isFile()) {
        const content = fs.readFileSync(outPath, 'utf8');
        return {
          available: true,
          stepDir: `steps/${idx}`,
          content,
        };
      }
    } catch {
      // Try fallback candidate if present.
    }
  }

  return { available: false };
}

const PHASE_META_TOOLS = new Set(['update_focus', 'update_steps']);

const TOOL_PHASE_GROUPS = Object.freeze({
  edit_file: { phaseId: 'build', labelZh: '鍛造實作', badgeColor: 'amber' },
  write_file: { phaseId: 'build', labelZh: '鍛造實作', badgeColor: 'amber' },
  run_command: { phaseId: 'verify', labelZh: '試煉驗證', badgeColor: 'emerald' },
  manage_task: { phaseId: 'verify', labelZh: '試煉驗證', badgeColor: 'emerald' },
  invoke_subagent: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  swarm: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  send_message: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  run_workflow: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  manage_subagents: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  define_subagent: { phaseId: 'delegate', labelZh: '小隊協作', badgeColor: 'gold' },
  exit_plan_mode: { phaseId: 'plan', labelZh: '戰術規劃', badgeColor: 'violet' },
  ask_question: { phaseId: 'plan', labelZh: '戰術規劃', badgeColor: 'violet' },
  update_steps: { phaseId: 'plan', labelZh: '戰術規劃', badgeColor: 'violet' },
  update_focus: { phaseId: 'plan', labelZh: '戰術規劃', badgeColor: 'violet' },
  read_file: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  search_web: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  list_plugin_accounts: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  call_mcp_tool: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  list_resources: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  read_resource: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
  search_marketplace: { phaseId: 'inspect', labelZh: '偵查探勘', badgeColor: 'cyan' },
});

/**
 * Derive current active phase, latest focus phrase, and step progress from active transcript steps.
 */
export function deriveActivePhase(activeSteps) {
  const steps = Array.isArray(activeSteps) ? activeSteps : [];
  if (steps.length === 0) {
    return {
      phaseId: 'idle',
      labelZh: '營地待機',
      badgeColor: 'slate',
      toolName: null,
      stepType: null,
      stepIndex: null,
      lineNumber: null,
      createdAt: null,
      focus: null,
      activeStepTitle: null,
      stepsDone: 0,
      stepsTotal: 0,
      isError: false,
    };
  }

  let focus = null;
  let activeStepTitle = null;
  let stepsDone = 0;
  let stepsTotal = 0;
  let foundFocus = false;
  let foundSteps = false;

  for (let i = steps.length - 1; i >= 0 && (!foundFocus || !foundSteps); i--) {
    const tcs = steps[i]?.tool_calls;
    if (!Array.isArray(tcs)) continue;
    for (let j = tcs.length - 1; j >= 0 && (!foundFocus || !foundSteps); j--) {
      const tc = tcs[j];
      if (!tc || typeof tc !== 'object') continue;
      if (!foundFocus && tc.name === 'update_focus' && typeof tc.args?.focus === 'string') {
        const trimmed = tc.args.focus.trim();
        focus = trimmed ? trimmed.slice(0, 120) : null;
        foundFocus = true;
      }
      if (!foundSteps && tc.name === 'update_steps' && Array.isArray(tc.args?.steps)) {
        const list = tc.args.steps;
        stepsTotal = list.length;
        stepsDone = list.filter((item) => item?.status === 'done').length;
        const inProg = list.find((item) => item?.status === 'in_progress' && typeof item?.title === 'string');
        activeStepTitle = inProg ? inProg.title.trim() || null : null;
        foundSteps = true;
      }
    }
  }

  const last = steps[steps.length - 1] || {};
  const stepType = typeof last.type === 'string' ? last.type : null;
  const stepIndex = Number.isInteger(last.step_index) ? last.step_index : null;
  const lineNumber = Number.isInteger(last.lineNumber) ? last.lineNumber : null;
  const createdAt = typeof last.created_at === 'string' ? last.created_at : null;

  let phaseId = 'tool';
  let labelZh = '系統事件';
  let badgeColor = 'slate';
  let toolName = null;
  let isError = false;

  if (stepType === 'ERROR_MESSAGE') {
    phaseId = 'error';
    labelZh = '異常中斷';
    badgeColor = 'red';
    isError = true;
  } else if (stepType === 'CHECKPOINT') {
    phaseId = 'checkpoint';
    labelZh = '營地重整';
    badgeColor = 'violet';
  } else if (stepType === 'USER_INPUT') {
    phaseId = 'awaiting';
    labelZh = '接收指令';
    badgeColor = 'cyan';
  } else if (stepType === 'PLANNER_RESPONSE') {
    const tcs = Array.isArray(last.tool_calls) ? last.tool_calls : [];
    if (tcs.length > 0) {
      let chosen = null;
      for (let i = tcs.length - 1; i >= 0; i--) {
        if (tcs[i]?.name && !PHASE_META_TOOLS.has(tcs[i].name)) {
          chosen = tcs[i];
          break;
        }
      }
      if (!chosen) {
        chosen = tcs[tcs.length - 1];
      }
      toolName = typeof chosen?.name === 'string' && chosen.name ? chosen.name : null;
      const mapped = toolName ? TOOL_PHASE_GROUPS[toolName] : null;
      if (mapped) {
        phaseId = mapped.phaseId;
        labelZh = mapped.labelZh;
        badgeColor = mapped.badgeColor;
      } else {
        phaseId = 'tool';
        labelZh = '施放技能';
        badgeColor = 'amber';
      }
    } else {
      phaseId = 'respond';
      labelZh = '結算回報';
      badgeColor = 'slate';
    }
  }

  return {
    phaseId,
    labelZh,
    badgeColor,
    toolName,
    stepType,
    stepIndex,
    lineNumber,
    createdAt,
    focus,
    activeStepTitle,
    stepsDone,
    stepsTotal,
    isError,
  };
}
