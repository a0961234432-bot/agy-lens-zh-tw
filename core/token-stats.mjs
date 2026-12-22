import fs from 'node:fs';
import path from 'node:path';

import {
  SAFE_ID_RE,
  assertSafeFlavor,
  discoverFlavors,
  getGeminiRoot,
  resolveConversationDir,
} from './paths.mjs';
import { listConversations } from './db.mjs';
import {
  getModelFamily,
  parseTranscriptIncremental,
} from './transcript-parser.mjs';

export const MAX_TOKEN_STATS_CACHE = 4096;

function createEmptyFamilyBucket() {
  return {
    conversations: 0,
    steps: 0,
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    promptTokens: 0,
    totalTokens: 0,
    cacheHitRatio: 0,
  };
}

function summarizeTranscriptFile(transcriptPath) {
  const parsed = parseTranscriptIncremental(transcriptPath);
  const activeSteps = Array.isArray(parsed.activeSteps) ? parsed.activeSteps : [];

  let steps = 0;
  let uncachedInputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  const modelMap = new Map();
  const families = new Set();

  for (const step of activeSteps) {
    if (!step || step.type !== 'PLANNER_RESPONSE') continue;

    const rawModel = typeof step.model === 'string' && step.model.trim()
      ? step.model.trim()
      : 'unknown';
    const family = getModelFamily(rawModel);
    const inTok = Number(step.input_tokens) || 0;
    const cacheTok = Number(step.cache_read_tokens) || 0;
    const outTok = Number(step.output_tokens) || 0;

    steps += 1;
    uncachedInputTokens += inTok;
    cacheReadTokens += cacheTok;
    outputTokens += outTok;
    families.add(family);

    let m = modelMap.get(rawModel);
    if (!m) {
      m = {
        model: rawModel,
        family,
        steps: 0,
        uncachedInputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
      };
      modelMap.set(rawModel, m);
    }
    m.steps += 1;
    m.uncachedInputTokens += inTok;
    m.cacheReadTokens += cacheTok;
    m.outputTokens += outTok;
  }

  let primaryModel = '';
  let bestScore = -1;
  for (const m of modelMap.values()) {
    const score = m.uncachedInputTokens + m.cacheReadTokens + m.outputTokens;
    if (score > bestScore || (score === bestScore && m.model < primaryModel)) {
      bestScore = score;
      primaryModel = m.model;
    }
  }

  return {
    steps,
    uncachedInputTokens,
    cacheReadTokens,
    outputTokens,
    models: [...modelMap.values()],
    families: [...families],
    primaryModel,
  };
}

function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

export function computeGlobalTokenStats(
  { geminiRoot, flavor, topN = 10 } = {},
  fileCache = new Map(),
) {
  if (flavor !== undefined && flavor !== null && flavor !== '') {
    assertSafeFlavor(flavor);
  }

  const resolvedRoot = getGeminiRoot(geminiRoot);
  const flavors = discoverFlavors(resolvedRoot);
  const targetFlavors = flavors.filter((f) => !flavor || f.flavor === flavor);

  const listed = listConversations({
    geminiRoot: resolvedRoot,
    flavor,
    includeSubagents: true,
    limit: null,
  });

  const convMap = new Map();
  for (const conv of listed.conversations) {
    const key = `${conv.flavor}:${conv.conversation_id}`;
    convMap.set(key, {
      conversation_id: conv.conversation_id,
      flavor: conv.flavor,
      title: conv.title || conv.preview || '',
    });
  }

  for (const f of targetFlavors) {
    if (!f.brainExists) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(f.brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (!SAFE_ID_RE.test(entry.name) || entry.name.includes('..')) continue;
      const key = `${f.flavor}:${entry.name}`;
      if (convMap.has(key)) continue;

      const resolved = resolveConversationDir(f.flavor, entry.name, resolvedRoot);
      const convStat = lstatSafe(resolved.convDir);
      if (!convStat || convStat.isSymbolicLink() || !convStat.isDirectory()) continue;
      const trStat = lstatSafe(resolved.transcriptPath);
      if (!trStat || trStat.isSymbolicLink() || !trStat.isFile()) continue;

      convMap.set(key, {
        conversation_id: entry.name,
        flavor: f.flavor,
        title: '',
      });
    }
  }

  const seenCacheKeys = new Set();
  let cacheHits = 0;
  let cacheMisses = 0;

  let transcriptsCount = 0;
  let totalPlannerSteps = 0;
  let totalUncachedInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;

  const byFamily = {
    gemini: createEmptyFamilyBucket(),
    claude: createEmptyFamilyBucket(),
    openai: createEmptyFamilyBucket(),
  };
  const byModelMap = new Map();
  const perConvSummaries = [];

  for (const conv of convMap.values()) {
    let resolved;
    try {
      resolved = resolveConversationDir(conv.flavor, conv.conversation_id, resolvedRoot);
    } catch {
      continue;
    }

    const convStat = lstatSafe(resolved.convDir);
    if (!convStat || convStat.isSymbolicLink() || !convStat.isDirectory()) {
      continue;
    }

    const trStat = lstatSafe(resolved.transcriptPath);
    if (!trStat || trStat.isSymbolicLink() || !trStat.isFile()) {
      continue;
    }

    transcriptsCount += 1;
    const cacheKey = path.resolve(resolved.transcriptPath);
    seenCacheKeys.add(cacheKey);

    let entry = fileCache.get(cacheKey);
    if (
      entry &&
      entry.ino === trStat.ino &&
      entry.size === trStat.size &&
      entry.mtimeMs === trStat.mtimeMs
    ) {
      cacheHits += 1;
      fileCache.delete(cacheKey);
      fileCache.set(cacheKey, entry);
    } else {
      cacheMisses += 1;
      const summary = summarizeTranscriptFile(resolved.transcriptPath);
      entry = {
        ino: trStat.ino,
        size: trStat.size,
        mtimeMs: trStat.mtimeMs,
        flavor: conv.flavor,
        geminiRoot: resolvedRoot,
        summary,
      };
      if (!fileCache.has(cacheKey) && fileCache.size >= MAX_TOKEN_STATS_CACHE) {
        const oldestKey = fileCache.keys().next().value;
        fileCache.delete(oldestKey);
      } else if (fileCache.has(cacheKey)) {
        fileCache.delete(cacheKey);
      }
      fileCache.set(cacheKey, entry);
    }

    const s = entry.summary;
    totalPlannerSteps += s.steps;
    totalUncachedInput += s.uncachedInputTokens;
    totalCacheRead += s.cacheReadTokens;
    totalOutput += s.outputTokens;

    for (const fam of s.families) {
      if (byFamily[fam]) {
        byFamily[fam].conversations += 1;
      }
    }

    for (const m of s.models) {
      const famBucket = byFamily[m.family];
      if (famBucket) {
        famBucket.steps += m.steps;
        famBucket.uncachedInputTokens += m.uncachedInputTokens;
        famBucket.cacheReadTokens += m.cacheReadTokens;
        famBucket.outputTokens += m.outputTokens;
      }

      let globalModel = byModelMap.get(m.model);
      if (!globalModel) {
        globalModel = {
          model: m.model,
          family: m.family,
          steps: 0,
          uncachedInputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          promptTokens: 0,
          totalTokens: 0,
          cacheHitRatio: 0,
        };
        byModelMap.set(m.model, globalModel);
      }
      globalModel.steps += m.steps;
      globalModel.uncachedInputTokens += m.uncachedInputTokens;
      globalModel.cacheReadTokens += m.cacheReadTokens;
      globalModel.outputTokens += m.outputTokens;
    }

    if (s.steps > 0) {
      const convPrompt = s.uncachedInputTokens + s.cacheReadTokens;
      const convTotal = convPrompt + s.outputTokens;
      perConvSummaries.push({
        conversation_id: conv.conversation_id,
        flavor: conv.flavor,
        title: conv.title,
        primaryModel: s.primaryModel || '',
        family: s.primaryModel ? getModelFamily(s.primaryModel) : 'gemini',
        steps: s.steps,
        uncachedInputTokens: s.uncachedInputTokens,
        cacheReadTokens: s.cacheReadTokens,
        outputTokens: s.outputTokens,
        promptTokens: convPrompt,
        totalTokens: convTotal,
        cacheHitRatio: convPrompt > 0 ? s.cacheReadTokens / convPrompt : 0,
      });
    }
  }

  // Prune deleted files (or files removed from the scanned scope) from fileCache
  for (const [cachedKey, cachedVal] of fileCache.entries()) {
    if (seenCacheKeys.has(cachedKey)) continue;
    if (cachedVal?.geminiRoot === resolvedRoot && (!flavor || cachedVal?.flavor === flavor)) {
      fileCache.delete(cachedKey);
    } else if (!fs.existsSync(cachedKey)) {
      fileCache.delete(cachedKey);
    }
  }

  for (const bucket of Object.values(byFamily)) {
    bucket.promptTokens = bucket.uncachedInputTokens + bucket.cacheReadTokens;
    bucket.totalTokens = bucket.promptTokens + bucket.outputTokens;
    bucket.cacheHitRatio = bucket.promptTokens > 0 ? bucket.cacheReadTokens / bucket.promptTokens : 0;
  }

  const byModel = [...byModelMap.values()]
    .map((m) => {
      const promptTokens = m.uncachedInputTokens + m.cacheReadTokens;
      const totalTokens = promptTokens + m.outputTokens;
      return {
        ...m,
        promptTokens,
        totalTokens,
        cacheHitRatio: promptTokens > 0 ? m.cacheReadTokens / promptTokens : 0,
      };
    })
    .sort((a, b) => (b.totalTokens - a.totalTokens) || (b.steps - a.steps) || a.model.localeCompare(b.model));

  const boundedTopN = Math.max(0, Number.isFinite(Number(topN)) ? Math.floor(Number(topN)) : 10);
  const topConversations = perConvSummaries
    .sort(
      (a, b) =>
        (b.totalTokens - a.totalTokens) ||
        (b.steps - a.steps) ||
        a.conversation_id.localeCompare(b.conversation_id),
    )
    .slice(0, boundedTopN);

  const totalPromptTokens = totalUncachedInput + totalCacheRead;
  const totalTokens = totalPromptTokens + totalOutput;
  const overallCacheHitRatio = totalPromptTokens > 0 ? totalCacheRead / totalPromptTokens : 0;

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    cacheHits,
    cacheMisses,
    totals: {
      conversations: convMap.size,
      transcripts: transcriptsCount,
      plannerSteps: totalPlannerSteps,
      uncachedInputTokens: totalUncachedInput,
      cacheReadTokens: totalCacheRead,
      outputTokens: totalOutput,
      promptTokens: totalPromptTokens,
      totalTokens,
      overallCacheHitRatio,
    },
    byFamily,
    byModel,
    topConversations,
  };
}
