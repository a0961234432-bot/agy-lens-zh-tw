import { createChiptuneSfx } from '/chiptune-sfx.js';
import { createPixelStage, renderMiniStepChart } from '/pixel-stage.js';

const STORAGE_KEYS = {
  stageCollapsed: 'agy_lens_stage_collapsed',
  sidebarCollapsed: 'agy_lens_sidebar_collapsed',
  autoFollow: 'agy_lens_auto_follow',
  lifeMode: 'agy_lens_camp_life',
};

function readBoolStorage(key, fallback) {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // Ignore storage error.
  }
  return fallback;
}

function writeBoolStorage(key, val) {
  try {
    window.localStorage.setItem(key, val ? 'true' : 'false');
  } catch {
    // Ignore storage error.
  }
}

function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('zh-Hant-TW');
}

function formatPercent(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatIsoShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('zh-Hant-TW', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusToZh(node) {
  if (node?.killed || node?.state === 'SUBAGENT_STATE_KILLED') {
    return { text: '已退場', cls: 'state-killed' };
  }
  if (
    node?.status === 'CASCADE_RUN_STATUS_RUNNING' ||
    node?.not_fully_idle ||
    node?.state === 'SUBAGENT_STATE_RUNNING'
  ) {
    return { text: '執行中', cls: 'state-running' };
  }
  return { text: '待命', cls: 'state-idle' };
}

function cacheTierZh(tier) {
  if (tier === 'warm') return { text: '暖火命中 (Warm)', cls: 'cache-warm' };
  if (tier === 'cooling') return { text: '餘燼保留 (Cooling)', cls: 'cache-cooling' };
  return { text: '已冷卻 (Cold)', cls: 'cache-cold' };
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// DOM refs
const els = {
  appShell: document.getElementById('app-shell'),
  workspaceGrid: document.querySelector('.workspace-grid'),
  leftSidebar: document.getElementById('left-sidebar'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  stagePanel: document.getElementById('stage-panel'),
  connBadge: document.getElementById('conn-badge'),
  activeConvTitle: document.getElementById('active-conv-title'),
  rewindBadge: document.getElementById('rewind-badge'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  btnToggleStage: document.getElementById('btn-toggle-stage'),
  btnToggleLife: document.getElementById('btn-toggle-life'),
  btnToggleFollow: document.getElementById('btn-toggle-follow'),
  btnToggleSfx: document.getElementById('btn-toggle-sfx'),
  btnRefreshNow: document.getElementById('btn-refresh-now'),

  hudContextNumbers: document.getElementById('hud-context-numbers'),
  contextBarWrap: document.getElementById('context-bar-wrap'),
  barCacheRead: document.getElementById('bar-cache-read'),
  barUncached: document.getElementById('bar-uncached'),
  barOutput: document.getElementById('bar-output'),
  compactionFlag: document.getElementById('compaction-flag'),
  hudTokenBreakdown: document.getElementById('hud-token-breakdown'),
  hudCompactionInfo: document.getElementById('hud-compaction-info'),
  hudCacheTier: document.getElementById('hud-cache-tier'),
  hudCacheCountdown: document.getElementById('hud-cache-countdown'),
  hudCacheDetail: document.getElementById('hud-cache-detail'),
  hudModelName: document.getElementById('hud-model-name'),
  hudSeriesMeta: document.getElementById('hud-series-meta'),
  miniStepChart: document.getElementById('mini-step-chart'),

  flavorFilter: document.getElementById('flavor-filter'),
  convSearch: document.getElementById('conv-search'),
  chkShowSubagents: document.getElementById('chk-show-subagents'),
  convCountBadge: document.getElementById('conv-count-badge'),
  convList: document.getElementById('conv-list'),
  squadCountBadge: document.getElementById('squad-count-badge'),
  squadTree: document.getElementById('squad-tree'),
  stageSelectedAgent: document.getElementById('stage-selected-agent'),
  pixelCampCanvas: document.getElementById('pixel-camp-canvas'),

  livePhasePill: document.getElementById('live-phase-pill'),
  livePhaseFocus: document.getElementById('live-phase-focus'),
  livePhaseProgress: document.getElementById('live-phase-progress'),
  btnJumpLatestStep: document.getElementById('btn-jump-latest-step'),
  recentArtifactsBar: document.getElementById('recent-artifacts-bar'),
  btnToggleQuickPreview: document.getElementById('btn-toggle-quick-preview'),
  quickArtifactDrawer: document.getElementById('quick-artifact-drawer'),
  quickArtifactMeta: document.getElementById('quick-artifact-meta'),
  quickArtifactBody: document.getElementById('quick-artifact-body'),
  btnOpenInArtifacts: document.getElementById('btn-open-in-artifacts'),
  btnCloseQuickPreview: document.getElementById('btn-close-quick-preview'),

  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanes: Array.from(document.querySelectorAll('.tab-pane')),
  tabMsgBadge: document.getElementById('tab-msg-badge'),
  tabArtBadge: document.getElementById('tab-art-badge'),
  transcriptScroll: document.getElementById('transcript-scroll'),
  transcriptList: document.getElementById('transcript-list'),
  btnNewActionsPill: document.getElementById('btn-new-actions-pill'),
  messagesList: document.getElementById('messages-list'),
  artifactsList: document.getElementById('artifacts-list'),
  artifactPreviewMeta: document.getElementById('artifact-preview-meta'),
  artifactPreviewBody: document.getElementById('artifact-preview-body'),
  snapshotsList: document.getElementById('snapshots-list'),
  snapshotDiffMeta: document.getElementById('snapshot-diff-meta'),
  snapshotDiffBody: document.getElementById('snapshot-diff-body'),
  swarmView: document.getElementById('swarm-view'),
  ftsSearchInput: document.getElementById('fts-search-input'),
  ftsFlavorFilter: document.getElementById('fts-flavor-filter'),
  ftsIncludeSubagents: document.getElementById('fts-include-subagents'),
  btnFtsSearch: document.getElementById('btn-fts-search'),
  ftsEngineBadge: document.getElementById('fts-engine-badge'),
  ftsResultSummary: document.getElementById('fts-result-summary'),
  ftsResultsList: document.getElementById('fts-results-list'),
  statsFlavorFilter: document.getElementById('stats-flavor-filter'),
  statsTopNSelect: document.getElementById('stats-topn-select'),
  btnRefreshStats: document.getElementById('btn-refresh-stats'),
  statsCacheTelemetry: document.getElementById('stats-cache-telemetry'),
  statsView: document.getElementById('stats-view'),
};

function extractLatestToolByNode(steps, nodeId) {
  if (!Array.isArray(steps) || !nodeId) return {};
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.type === 'PLANNER_RESPONSE' && Array.isArray(s.tool_calls) && s.tool_calls.length > 0) {
      const lastCall = s.tool_calls[s.tool_calls.length - 1];
      if (lastCall?.name) {
        return { [nodeId]: String(lastCall.name) };
      }
    }
  }
  return {};
}

const initialLifeMode = readBoolStorage(STORAGE_KEYS.lifeMode, true);
const sfx = createChiptuneSfx();
const stage = createPixelStage(els.pixelCampCanvas, {
  lifeMode: initialLifeMode,
  onSelectNode(nodeId) {
    sfx.playSelectCue();
    selectSquadNode(nodeId);
  },
  onInteractProp(propId) {
    sfx.playSelectCue();
    if (propId === 'board') {
      switchTab('artifacts');
    } else if (propId === 'obelisk') {
      stage.triggerCheckpointBeam();
      switchTab('transcript');
      const checkpoints = els.transcriptList.querySelectorAll('.step-checkpoint');
      const target = checkpoints.length ? checkpoints[checkpoints.length - 1] : null;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('is-flash-highlight');
        setTimeout(() => {
          target.classList.remove('is-flash-highlight');
        }, 1800);
      }
    } else if (propId === 'tent') {
      if (appState.selectedQuestId) {
        selectSquadNode(appState.selectedQuestId, appState.selectedFlavor);
      }
    }
  },
});

const appState = {
  conversations: [],
  selectedQuestId: null,
  selectedFlavor: null,
  inspectedNodeId: null,
  inspectedFlavor: null,
  hierarchy: null,
  overview: null,
  transcriptData: null,
  activeTab: 'transcript',
  stageCollapsed: readBoolStorage(STORAGE_KEYS.stageCollapsed, false),
  sidebarCollapsed: readBoolStorage(STORAGE_KEYS.sidebarCollapsed, false),
  autoFollow: readBoolStorage(STORAGE_KEYS.autoFollow, true),
  lifeMode: initialLifeMode,
  newActionsCount: 0,
  lastStepCount: 0,
  lastCheckpointCount: 0,
  lastMessageIds: new Set(),
  lastCompactionAlertKey: null,
  lastErrorCount: 0,
  cacheTickBaseMs: Date.now(),
  lastMetrics1c: null,
  selectedArtifactPath: null,
  quickPreviewOpen: false,
  quickPreviewPath: null,
  selectedCommitHash: null,
  statsLoaded: false,
  eventSource: null,
  sseReconnectTimer: null,
};

function syncLayoutPreferences() {
  const isSmall = window.innerWidth < 960;
  els.stagePanel.classList.toggle('is-collapsed', appState.stageCollapsed);
  stage.setCollapsed(appState.stageCollapsed);
  els.btnToggleStage.classList.toggle('is-active', !appState.stageCollapsed);
  els.btnToggleStage.textContent = appState.stageCollapsed
    ? '⛺ 展開營地 (Alt+C)'
    : '⛺ 營地 (Alt+C)';

  if (els.btnToggleLife) {
    els.btnToggleLife.classList.toggle('is-active', appState.lifeMode);
    els.btnToggleLife.textContent = appState.lifeMode
      ? '🏕 生活: 開 (Alt+L)'
      : '🏕 生活: 關 (Alt+L)';
  }

  if (isSmall) {
    els.workspaceGrid.classList.remove('sidebar-collapsed');
    const drawerOpen = !appState.sidebarCollapsed;
    els.leftSidebar.classList.toggle('drawer-open', drawerOpen);
    els.drawerBackdrop.classList.toggle('hidden', !drawerOpen);
  } else {
    els.leftSidebar.classList.remove('drawer-open');
    els.drawerBackdrop.classList.add('hidden');
    els.workspaceGrid.classList.toggle('sidebar-collapsed', appState.sidebarCollapsed);
  }

  els.btnToggleFollow.classList.toggle('is-active', appState.autoFollow);
  els.btnToggleFollow.textContent = appState.autoFollow
    ? '⬇ 追隨: 開 (Alt+F)'
    : '⬇ 追隨: 停 (Alt+F)';

  const muted = sfx.isMuted();
  els.btnToggleSfx.classList.toggle('is-active', !muted);
  els.btnToggleSfx.textContent = muted ? '🔇 音效: 靜音 (Alt+M)' : '🔊 音效: 開啟 (Alt+M)';
}

function updateNewActionsPill() {
  if (appState.newActionsCount > 0 && !appState.autoFollow) {
    els.btnNewActionsPill.textContent = `⬇ ${appState.newActionsCount} 筆新行動`;
    els.btnNewActionsPill.classList.remove('hidden');
  } else {
    els.btnNewActionsPill.classList.add('hidden');
  }
}

function scrollToTranscriptBottom() {
  els.transcriptScroll.scrollTop = els.transcriptScroll.scrollHeight;
  appState.newActionsCount = 0;
  updateNewActionsPill();
}

function renderHud1C(metrics1c, rewindCount = 0) {
  appState.lastMetrics1c = metrics1c || null;
  appState.cacheTickBaseMs = Date.now();

  if (rewindCount > 0) {
    els.rewindBadge.textContent = `⏪ 時光倒流摺疊: ${rewindCount} 次`;
    els.rewindBadge.classList.remove('hidden');
  } else {
    els.rewindBadge.classList.add('hidden');
  }

  if (!metrics1c) {
    els.hudContextNumbers.textContent = '0 / 512,000 (0.0%)';
    els.barCacheRead.style.width = '0%';
    els.barUncached.style.width = '0%';
    els.barOutput.style.width = '0%';
    els.compactionFlag.style.left = '92.8%';
    els.hudTokenBreakdown.textContent = '快取: 0 | 新輸入: 0 | 輸出: 0';
    els.hudCompactionInfo.textContent = '壓縮線: 475,000 | 預估剩餘: —';
    renderMiniStepChart(els.miniStepChart, null);
    renderCacheCountdown();
    return;
  }

  const win = Math.max(1, metrics1c.contextWindowTokens || 512_000);
  const curr = metrics1c.currentContextTokens || 0;
  const cachePct = Math.min(100, (metrics1c.cacheReadTokens / win) * 100);
  const uncachedPct = Math.min(100 - cachePct, (metrics1c.uncachedInputTokens / win) * 100);
  const outputPct = Math.min(
    100 - cachePct - uncachedPct,
    (metrics1c.outputTokens / win) * 100,
  );
  const threshPct = Math.min(99, Math.max(2, (metrics1c.compactionThreshold / win) * 100));

  els.hudContextNumbers.textContent = `${formatNumber(curr)} / ${formatNumber(win)} (${formatPercent(metrics1c.windowRatio)})`;
  els.contextBarWrap.setAttribute('aria-valuenow', String(Math.round(metrics1c.windowRatio * 100)));
  els.contextBarWrap.classList.toggle('is-alert', Boolean(metrics1c.compactionAlert));
  els.contextBarWrap.classList.toggle('is-overflow', Boolean(metrics1c.overflow));

  els.barCacheRead.style.width = `${cachePct.toFixed(2)}%`;
  els.barUncached.style.width = `${uncachedPct.toFixed(2)}%`;
  els.barOutput.style.width = `${outputPct.toFixed(2)}%`;
  els.compactionFlag.style.left = `${threshPct.toFixed(2)}%`;

  els.hudTokenBreakdown.textContent = `快取: ${formatNumber(metrics1c.cacheReadTokens)} | 新輸入: ${formatNumber(metrics1c.uncachedInputTokens)} | 輸出: ${formatNumber(metrics1c.outputTokens)}`;

  const remText =
    metrics1c.estimatedStepsRemaining === null || metrics1c.estimatedStepsRemaining === undefined
      ? '樣本不足'
      : metrics1c.estimatedStepsRemaining === 0
        ? '已達壓縮警戒'
        : `~${metrics1c.estimatedStepsRemaining} 步`;
  els.hudCompactionInfo.textContent = `壓縮線: ${formatNumber(metrics1c.compactionThreshold)} (${formatPercent(metrics1c.compactionRatio)}) | 預估剩餘: ${remText}`;

  els.hudModelName.textContent = `模型: ${metrics1c.model || '—'}`;
  els.hudSeriesMeta.textContent = `${(metrics1c.series || []).length} 筆樣本`;

  renderMiniStepChart(els.miniStepChart, metrics1c);
  renderCacheCountdown();
}

function renderCacheCountdown() {
  const m = appState.lastMetrics1c;
  const heat = m?.cacheHeat;
  if (!heat) {
    els.hudCacheTier.textContent = '已冷卻 (Cold)';
    els.hudCacheTier.className = 'cache-badge cache-cold';
    els.hudCacheCountdown.textContent = '剩餘保留: —';
    els.hudCacheDetail.textContent = '家族: gemini | 命中率: 0.0%';
    return;
  }

  const elapsedSec = Math.max(0, (Date.now() - appState.cacheTickBaseMs) / 1000);
  const warmRem = Math.max(0, (heat.warmRemainingSeconds || 0) - elapsedSec);
  const coolRem = Math.max(0, (heat.coolingRemainingSeconds || 0) - elapsedSec);

  let liveTier = 'cold';
  if (heat.ageSeconds !== null && warmRem > 0) {
    liveTier = 'warm';
  } else if (heat.ageSeconds !== null && coolRem > 0) {
    liveTier = 'cooling';
  }

  const badge = cacheTierZh(liveTier);
  els.hudCacheTier.textContent = badge.text;
  els.hudCacheTier.className = `cache-badge ${badge.cls}`;

  if (liveTier === 'warm') {
    els.hudCacheCountdown.textContent = `暖火剩餘: ${formatDuration(warmRem)} (總保留 ${formatDuration(coolRem)})`;
  } else if (liveTier === 'cooling') {
    els.hudCacheCountdown.textContent = `餘燼剩餘: ${formatDuration(coolRem)}`;
  } else {
    els.hudCacheCountdown.textContent = '剩餘保留: 00:00 (已過期)';
  }

  els.hudCacheDetail.textContent = `家族: ${heat.family} (TTL ${Math.round((heat.ttlSeconds || 0) / 60)}m) | 命中率: ${formatPercent(heat.cacheHitRatio)}`;
}

function renderConversationList() {
  clearElement(els.convList);
  els.convCountBadge.textContent = String(appState.conversations.length);

  if (!appState.conversations.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = '目前篩選條件下無對話紀錄';
    els.convList.appendChild(empty);
    return;
  }

  for (const conv of appState.conversations) {
    const li = document.createElement('li');
    li.className = 'conv-item';
    li.setAttribute('role', 'option');
    const isSel =
      conv.conversation_id === appState.selectedQuestId &&
      (!appState.selectedFlavor || conv.flavor === appState.selectedFlavor);
    if (isSel) {
      li.classList.add('is-selected');
      li.setAttribute('aria-selected', 'true');
    }

    const top = document.createElement('div');
    top.className = 'conv-item-top';

    const title = document.createElement('span');
    title.className = 'conv-title';
    title.textContent = conv.title || conv.preview || conv.conversation_id.slice(0, 12);
    top.appendChild(title);

    const flavorTag = document.createElement('span');
    flavorTag.className = 'flavor-tag';
    flavorTag.textContent = conv.flavor;
    top.appendChild(flavorTag);

    const meta = document.createElement('div');
    meta.className = 'conv-meta mono-num';

    const st = statusToZh(conv);
    const leftMeta = document.createElement('span');
    leftMeta.textContent = `${st.text} · ${conv.step_count} 步`;

    const rightMeta = document.createElement('span');
    rightMeta.textContent = formatIsoShort(conv.last_modified_time);

    meta.appendChild(leftMeta);
    meta.appendChild(rightMeta);

    li.appendChild(top);
    li.appendChild(meta);

    li.addEventListener('click', () => {
      sfx.playSelectCue();
      selectQuest(conv.conversation_id, conv.flavor);
    });

    els.convList.appendChild(li);
  }
}

function renderSquadTree() {
  clearElement(els.squadTree);
  const hierarchy = appState.hierarchy;
  if (!hierarchy || !hierarchy.tree) {
    els.squadCountBadge.textContent = '0';
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '尚未載入小隊編制';
    els.squadTree.appendChild(empty);
    return;
  }

  els.squadCountBadge.textContent = String((hierarchy.nodes || []).length);

  function buildTreeDom(node, isRoot) {
    const wrap = document.createElement('div');
    wrap.className = 'squad-node';

    const card = document.createElement('div');
    card.className = 'squad-node-card';
    const st = statusToZh(node);
    if (st.cls === 'state-killed') {
      card.classList.add('is-killed');
    }
    if (node.conversationId === appState.inspectedNodeId) {
      card.classList.add('is-selected');
    }

    const left = document.createElement('div');
    left.style.minWidth = '0';

    const nameEl = document.createElement('div');
    nameEl.style.fontWeight = '700';
    nameEl.style.overflow = 'hidden';
    nameEl.style.textOverflow = 'ellipsis';
    nameEl.style.whiteSpace = 'nowrap';
    nameEl.textContent = `${isRoot ? '👑 ' : '⚔ '}${node.displayName || node.conversationId.slice(0, 8)}`;

    const subEl = document.createElement('div');
    subEl.className = 'mono-num';
    subEl.style.fontSize = '10px';
    subEl.style.color = '#98a6c4';
    subEl.textContent = `${node.conversationId.slice(0, 8)}${node.spawnStepIndex !== null ? ` · 召喚步 #${node.spawnStepIndex}` : ''}`;

    left.appendChild(nameEl);
    left.appendChild(subEl);

    const badge = document.createElement('span');
    badge.className = `node-state-badge ${st.cls}`;
    badge.textContent = st.text;

    card.appendChild(left);
    card.appendChild(badge);

    card.addEventListener('click', () => {
      sfx.playSelectCue();
      selectSquadNode(node.conversationId, node.flavor);
    });

    wrap.appendChild(card);

    if (Array.isArray(node.children) && node.children.length > 0) {
      const childWrap = document.createElement('div');
      childWrap.className = 'squad-node-children';
      for (const child of node.children) {
        childWrap.appendChild(buildTreeDom(child, false));
      }
      wrap.appendChild(childWrap);
    }

    return wrap;
  }

  els.squadTree.appendChild(buildTreeDom(hierarchy.tree, true));
}

function updateSelectedAgentChip() {
  const node = (appState.hierarchy?.nodes || []).find(
    (n) => n.conversationId === appState.inspectedNodeId,
  );
  if (!node) {
    els.stageSelectedAgent.textContent = '主指揮官';
    return;
  }
  const prefix = node.conversationId === appState.selectedQuestId ? '主指揮官: ' : '檢視成員: ';
  els.stageSelectedAgent.textContent = `${prefix}${node.displayName || node.conversationId.slice(0, 8)}`;
}

async function loadStepFullAndOutput(step, container, btn) {
  const convId = appState.inspectedNodeId;
  const flavor = appState.inspectedFlavor;
  const lineNumber = step.lineNumber;
  if (!convId || !Number.isInteger(lineNumber)) return;

  btn.disabled = true;
  btn.textContent = '讀取完整內容中...';

  const params = new URLSearchParams();
  if (flavor) params.set('flavor', flavor);
  if (typeof step.step_index === 'number') params.set('stepIndex', String(step.step_index));

  try {
    let payload;
    try {
      payload = await fetchJson(
        `/api/conversations/${encodeURIComponent(convId)}/steps/${lineNumber}/full?${params.toString()}`,
      );
    } catch (err) {
      if (err.status === 404) {
        payload = await fetchJson(
          `/api/conversations/${encodeURIComponent(convId)}/steps/${lineNumber}/output?${params.toString()}`,
        );
      } else {
        throw err;
      }
    }

    clearElement(container);

    if (payload.step) {
      const fullLabel = document.createElement('div');
      fullLabel.style.color = '#fbbf24';
      fullLabel.style.fontSize = '11px';
      fullLabel.textContent = `✨ 完整軌跡 (transcript_full.jsonl #${lineNumber})`;
      container.appendChild(fullLabel);

      if (payload.step.content) {
        const preContent = document.createElement('pre');
        preContent.className = 'tool-detail-pre';
        preContent.textContent = payload.step.content;
        container.appendChild(preContent);
      }
      if (Array.isArray(payload.step.tool_calls) && payload.step.tool_calls.length > 0) {
        const preTools = document.createElement('pre');
        preTools.className = 'tool-detail-pre';
        preTools.textContent = JSON.stringify(payload.step.tool_calls, null, 2);
        container.appendChild(preTools);
      }
    }

    if (payload.stepOutput?.available) {
      const outLabel = document.createElement('div');
      outLabel.style.color = '#4ade80';
      outLabel.style.fontSize = '11px';
      outLabel.style.marginTop = '6px';
      outLabel.textContent = `📄 技能執行輸出 (${payload.stepOutput.stepDir}/output.txt)`;
      container.appendChild(outLabel);

      const preOut = document.createElement('pre');
      preOut.className = 'tool-detail-pre';
      preOut.textContent = payload.stepOutput.content;
      container.appendChild(preOut);
    } else if (!payload.step) {
      const noOut = document.createElement('div');
      noOut.style.color = '#98a6c4';
      noOut.style.fontSize = '11px';
      noOut.textContent = '此步驟無額外 output.txt 或完整軌跡檔';
      container.appendChild(noOut);
    }

    btn.textContent = '已載入完整詳情';
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '重試載入完整詳情';
    clearElement(container);
    const errEl = document.createElement('div');
    errEl.style.color = '#ef4444';
    errEl.textContent = `載入失敗: ${err.message}`;
    container.appendChild(errEl);
  }
}

function renderTranscript(steps) {
  const prevScrollTop = els.transcriptScroll.scrollTop;
  const wasAtBottom =
    els.transcriptScroll.scrollHeight - els.transcriptScroll.scrollTop - els.transcriptScroll.clientHeight < 36;

  clearElement(els.transcriptList);

  if (appState.inspectedNodeId && appState.inspectedNodeId !== appState.selectedQuestId) {
    const backBanner = document.createElement('div');
    backBanner.className = 'step-card step-system';
    backBanner.style.flexDirection = 'row';
    backBanner.style.justifyContent = 'space-between';
    backBanner.style.alignItems = 'center';

    const label = document.createElement('span');
    label.textContent = `🔎 目前檢視子代理軌跡: ${appState.inspectedNodeId}`;
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'pixel-btn';
    backBtn.textContent = '↩ 返回主指揮官';
    backBtn.addEventListener('click', () => {
      selectSquadNode(appState.selectedQuestId, appState.selectedFlavor);
    });

    backBanner.appendChild(label);
    backBanner.appendChild(backBtn);
    els.transcriptList.appendChild(backBanner);
  }

  if (!Array.isArray(steps) || steps.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '此冒險尚無執行軌跡 (transcript.jsonl 為空或尚未產生)';
    els.transcriptList.appendChild(empty);
    return;
  }

  for (let idx = 0; idx < steps.length; idx++) {
    const step = steps[idx];
    const isLatestStep = idx === steps.length - 1;
    const card = document.createElement('article');
    card.className = isLatestStep ? 'step-card is-latest-active' : 'step-card';

    const header = document.createElement('div');
    header.className = 'step-header mono-num';

    const typeSpan = document.createElement('span');
    typeSpan.className = 'step-type-tag';

    if (step.type === 'USER_INPUT') {
      card.classList.add('step-user');
      typeSpan.textContent = `🧑 冒險者指令 (USER_INPUT) #${step.step_index ?? step.lineNumber}`;
    } else if (step.type === 'PLANNER_RESPONSE') {
      card.classList.add('step-planner');
      typeSpan.textContent = `🧙 戰術回應 (PLANNER_RESPONSE) #${step.step_index ?? step.lineNumber}`;
    } else if (step.type === 'CHECKPOINT') {
      card.classList.add('step-checkpoint');
      typeSpan.textContent = `🚩 營地重整存檔點 (CHECKPOINT) #${step.step_index ?? step.lineNumber}`;
    } else if (step.type === 'ERROR_MESSAGE') {
      card.classList.add('step-error');
      typeSpan.textContent = `💥 異常警訊 (ERROR_MESSAGE) #${step.step_index ?? step.lineNumber}`;
    } else {
      card.classList.add('step-system');
      typeSpan.textContent = `⚙ ${step.type || 'EVENT'} #${step.step_index ?? step.lineNumber}`;
    }

    const rightHead = document.createElement('span');
    const tokSummary =
      step.type === 'PLANNER_RESPONSE' || step.type === 'CHECKPOINT'
        ? ` | 快取 ${formatNumber(step.cache_read_tokens)} / 新 ${formatNumber(step.input_tokens)} / 出 ${formatNumber(step.output_tokens)}`
        : '';
    rightHead.textContent = `line ${step.lineNumber} · ${formatIsoShort(step.created_at)}${tokSummary}`;

    header.appendChild(typeSpan);
    if (isLatestStep) {
      const latestBadge = document.createElement('span');
      latestBadge.className = 'active-step-badge';
      latestBadge.textContent = '★ 最新';
      typeSpan.appendChild(latestBadge);
    }
    header.appendChild(rightHead);
    card.appendChild(header);

    // Thinking (2-line preview + expand toggle)
    if (typeof step.thinking === 'string' && step.thinking.trim()) {
      const thinkBox = document.createElement('div');
      thinkBox.className = 'thinking-box';

      const thinkLabel = document.createElement('div');
      thinkLabel.style.fontSize = '11px';
      thinkLabel.style.color = '#93c5fd';
      thinkLabel.textContent = '💭 戰術詠唱 (Thinking)';

      const thinkText = document.createElement('div');
      thinkText.className = 'thinking-preview is-clamped';
      thinkText.textContent = step.thinking;

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'inline-link-btn';
      toggleBtn.textContent = '展開完整詠唱';
      toggleBtn.addEventListener('click', () => {
        const clamped = thinkText.classList.toggle('is-clamped');
        toggleBtn.textContent = clamped ? '展開完整詠唱' : '收合詠唱';
      });

      thinkBox.appendChild(thinkLabel);
      thinkBox.appendChild(thinkText);
      thinkBox.appendChild(toggleBtn);
      card.appendChild(thinkBox);
    }

    // Content / Error
    if (typeof step.content === 'string' && step.content.trim()) {
      const contentEl = document.createElement('div');
      contentEl.className = 'step-content-text';
      contentEl.textContent = step.content;
      card.appendChild(contentEl);
    }

    if (step.error) {
      const errEl = document.createElement('pre');
      errEl.className = 'tool-detail-pre';
      errEl.style.color = '#fca5a5';
      errEl.textContent =
        typeof step.error === 'string' ? step.error : JSON.stringify(step.error, null, 2);
      card.appendChild(errEl);
    }

    // Tool Calls with skill badges + args + on-demand full/output
    if (Array.isArray(step.tool_calls) && step.tool_calls.length > 0) {
      const toolsList = document.createElement('div');
      toolsList.className = 'tools-list';

      for (const tc of step.tool_calls) {
        const toolItem = document.createElement('div');
        toolItem.className = 'tool-item';

        const toolHead = document.createElement('div');
        toolHead.className = 'tool-head';

        const badge = document.createElement('span');
        badge.className = 'skill-badge';
        badge.textContent = `⚡ 施放技能 (Tool): ${tc?.name || 'unknown'}`;

        const btnGroup = document.createElement('div');
        btnGroup.style.display = 'flex';
        btnGroup.style.gap = '6px';

        const argsPre = document.createElement('pre');
        argsPre.className = 'tool-detail-pre hidden';
        argsPre.textContent = JSON.stringify(tc?.args ?? {}, null, 2);

        const toggleArgsBtn = document.createElement('button');
        toggleArgsBtn.type = 'button';
        toggleArgsBtn.className = 'inline-link-btn';
        toggleArgsBtn.textContent = '展開參數 (Args)';
        toggleArgsBtn.addEventListener('click', () => {
          const isHidden = argsPre.classList.toggle('hidden');
          toggleArgsBtn.textContent = isHidden ? '展開參數 (Args)' : '收合參數';
        });

        const fullBox = document.createElement('div');
        const fullBtn = document.createElement('button');
        fullBtn.type = 'button';
        fullBtn.className = 'inline-link-btn';
        fullBtn.textContent = step.hasFullVersion ? '載入完整步驟 & 輸出' : '載入技能輸出 (output.txt)';
        fullBtn.addEventListener('click', () => {
          loadStepFullAndOutput(step, fullBox, fullBtn);
        });

        btnGroup.appendChild(toggleArgsBtn);
        btnGroup.appendChild(fullBtn);
        toolHead.appendChild(badge);
        toolHead.appendChild(btnGroup);
        toolItem.appendChild(toolHead);
        toolItem.appendChild(argsPre);
        toolItem.appendChild(fullBox);
        toolsList.appendChild(toolItem);
      }

      card.appendChild(toolsList);
    } else if (step.hasFullVersion) {
      const fullBox = document.createElement('div');
      const fullBtn = document.createElement('button');
      fullBtn.type = 'button';
      fullBtn.className = 'inline-link-btn';
      fullBtn.textContent = '載入完整未截斷內容 (transcript_full)';
      fullBtn.addEventListener('click', () => {
        loadStepFullAndOutput(step, fullBox, fullBtn);
      });
      card.appendChild(fullBtn);
      card.appendChild(fullBox);
    }

    els.transcriptList.appendChild(card);
  }

  if (appState.autoFollow) {
    scrollToTranscriptBottom();
  } else if (!wasAtBottom) {
    els.transcriptScroll.scrollTop = prevScrollTop;
  }
}

function renderMessages(messagesObj) {
  clearElement(els.messagesList);
  const messages = messagesObj?.messages || [];
  const unreadCount = messagesObj?.unreadCount || 0;

  if (unreadCount > 0) {
    els.tabMsgBadge.textContent = String(unreadCount);
    els.tabMsgBadge.classList.remove('hidden');
  } else {
    els.tabMsgBadge.classList.add('hidden');
  }

  if (!messagesObj?.available || messages.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '目前無跨代理傳訊捲軸 (Messages)';
    els.messagesList.appendChild(empty);
    return;
  }

  for (const msg of messages) {
    const card = document.createElement('article');
    card.className = `msg-dialog${msg.read ? '' : ' is-unread'}`;

    const head = document.createElement('div');
    head.className = 'msg-head mono-num';

    const route = document.createElement('span');
    const title = msg.renderDetails?.messageTitle ? `[${msg.renderDetails.messageTitle}] ` : '';
    route.textContent = `${title}${String(msg.sender || '?').slice(0, 8)} ➔ ${String(msg.recipient || '?').slice(0, 8)} · ${formatIsoShort(msg.timestamp)}`;

    const badge = document.createElement('span');
    badge.className = `read-badge ${msg.read ? 'read' : 'unread'}`;
    badge.textContent = msg.read ? '已讀' : '未讀';

    head.appendChild(route);
    head.appendChild(badge);

    const body = document.createElement('div');
    body.className = 'step-content-text';
    body.textContent = msg.content || '';

    card.appendChild(head);
    card.appendChild(body);
    card.addEventListener('click', () => {
      stage.triggerScrollFlight(msg.sender, msg.recipient);
    });

    els.messagesList.appendChild(card);
  }
}

async function loadArtifactPreview(artPath) {
  appState.selectedArtifactPath = artPath;
  renderArtifactsList(appState.transcriptData?.artifacts);
  renderRecentArtifactsStrip(appState.transcriptData?.artifacts);

  const convId = appState.inspectedNodeId;
  const flavor = appState.inspectedFlavor;
  if (!convId) return;

  els.artifactPreviewMeta.textContent = `載入中: ${artPath}`;
  clearElement(els.artifactPreviewBody);

  const encodedRel = artPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const params = flavor ? `?flavor=${encodeURIComponent(flavor)}` : '';
  const url = `/api/conversations/${encodeURIComponent(convId)}/artifacts/${encodedRel}${params}`;

  try {
    const res = await fetch(url, { cache: 'no-store' });
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    els.artifactPreviewMeta.textContent = `📄 ${artPath} (${ctype})`;
    if (ctype.startsWith('image/')) {
      const img = document.createElement('img');
      img.className = 'preview-img';
      img.alt = artPath;
      img.src = url;
      els.artifactPreviewBody.appendChild(img);
    } else {
      const text = await res.text();
      const pre = document.createElement('pre');
      pre.className = 'diff-pre mono-num';
      pre.textContent = text;
      els.artifactPreviewBody.appendChild(pre);
    }
  } catch (err) {
    els.artifactPreviewMeta.textContent = `讀取失敗: ${artPath} (${err.message})`;
  }
}

function renderArtifactsList(artifactsObj) {
  clearElement(els.artifactsList);
  const files = artifactsObj?.files || [];

  if (files.length > 0) {
    els.tabArtBadge.textContent = String(files.length);
    els.tabArtBadge.classList.remove('hidden');
  } else {
    els.tabArtBadge.classList.add('hidden');
  }

  if (!artifactsObj?.available || files.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = '產物寶箱目前空無一物';
    els.artifactsList.appendChild(empty);
    return;
  }

  for (const file of files) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'list-entry-btn';
    if (file.path === appState.selectedArtifactPath) {
      btn.classList.add('is-selected');
    }

    const nameEl = document.createElement('span');
    nameEl.style.fontWeight = '700';
    nameEl.textContent = file.path;

    const subEl = document.createElement('span');
    subEl.className = 'mono-num';
    subEl.style.fontSize = '10px';
    subEl.style.color = '#98a6c4';
    subEl.textContent = `[${file.kind}] ${formatNumber(file.size)} B`;

    btn.appendChild(nameEl);
    btn.appendChild(subEl);

    if (file.metadata?.summary) {
      const sumEl = document.createElement('span');
      sumEl.style.fontSize = '11px';
      sumEl.style.color = '#cbd5e1';
      sumEl.textContent = String(file.metadata.summary).slice(0, 72);
      btn.appendChild(sumEl);
    }

    btn.addEventListener('click', () => {
      loadArtifactPreview(file.path);
    });
    li.appendChild(btn);
  els.artifactsList.appendChild(li);
  }
}

function formatShortTimeMs(mtimeMs) {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return '';
  const d = new Date(mtimeMs);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-Hant-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function renderActivePhase(activePhase) {
  const phase = activePhase || {
    phaseId: 'idle',
    labelZh: '營地待機',
    badgeColor: 'slate',
    toolName: null,
    focus: null,
    activeStepTitle: null,
    stepsDone: 0,
    stepsTotal: 0,
  };

  const pillText = phase.toolName
    ? `● ${phase.labelZh} (${phase.toolName})`
    : `● ${phase.labelZh}`;
  els.livePhasePill.textContent = pillText;
  els.livePhasePill.className = `phase-pill phase-${phase.badgeColor || 'slate'}`;

  if (els.stagePanel) {
    els.stagePanel.dataset.phase = phase.phaseId || 'idle';
  }

  const focusText =
    phase.focus ||
    phase.activeStepTitle ||
    (phase.toolName ? `目前技能: ${phase.toolName}` : '尚無活躍焦點');
  els.livePhaseFocus.textContent = focusText;
  els.livePhaseFocus.title = focusText;

  if (phase.stepsTotal > 0) {
    els.livePhaseProgress.textContent = `步驟 ${phase.stepsDone}/${phase.stepsTotal}`;
    els.livePhaseProgress.classList.remove('hidden');
  } else {
    els.livePhaseProgress.classList.add('hidden');
  }
}

function getRecentArtifacts(artifactsObj) {
  if (Array.isArray(artifactsObj?.recentFiles) && artifactsObj.recentFiles.length > 0) {
    return artifactsObj.recentFiles.slice(0, 3);
  }
  const files = Array.isArray(artifactsObj?.files) ? [...artifactsObj.files] : [];
  files.sort((a, b) => (b.mtimeMs - a.mtimeMs) || String(a.path).localeCompare(String(b.path)));
  return files.slice(0, 3);
}

function closeQuickArtifactDrawer() {
  appState.quickPreviewOpen = false;
  els.quickArtifactDrawer.classList.add('hidden');
  renderRecentArtifactsStrip(appState.transcriptData?.artifacts);
}

async function loadQuickArtifactPreview(artPath) {
  if (!artPath) return;
  const convId = appState.inspectedNodeId;
  const flavor = appState.inspectedFlavor;
  if (!convId) return;

  appState.quickPreviewOpen = true;
  appState.quickPreviewPath = artPath;
  els.quickArtifactDrawer.classList.remove('hidden');
  renderRecentArtifactsStrip(appState.transcriptData?.artifacts);

  els.quickArtifactMeta.textContent = `載入中: ${artPath}`;
  clearElement(els.quickArtifactBody);

  const encodedRel = artPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const params = flavor ? `?flavor=${encodeURIComponent(flavor)}` : '';
  const url = `/api/conversations/${encodeURIComponent(convId)}/artifacts/${encodedRel}${params}`;

  try {
    const res = await fetch(url, { cache: 'no-store' });
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    els.quickArtifactMeta.textContent = `💎 ${artPath} (${ctype})`;
    if (ctype.startsWith('image/')) {
      const img = document.createElement('img');
      img.className = 'preview-img';
      img.alt = artPath;
      img.src = url;
      els.quickArtifactBody.appendChild(img);
    } else {
      const fullText = await res.text();
      const maxChars = 12000;
      const truncated = fullText.length > maxChars;
      const displayText = truncated
        ? `${fullText.slice(0, maxChars)}\n\n... [已截斷，共 ${formatNumber(fullText.length)} 字元；點「📂 寶箱檢視」查看完整內容]`
        : fullText;
      const pre = document.createElement('pre');
      pre.className = 'diff-pre mono-num';
      pre.textContent = displayText;
      els.quickArtifactBody.appendChild(pre);
    }
  } catch (err) {
    els.quickArtifactMeta.textContent = `讀取失敗: ${artPath} (${err.message})`;
  }
}

function renderRecentArtifactsStrip(artifactsObj) {
  clearElement(els.recentArtifactsBar);
  const recent = getRecentArtifacts(artifactsObj);

  if (!artifactsObj?.available || recent.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'recent-art-empty';
    empty.textContent = '尚無產物';
    els.recentArtifactsBar.appendChild(empty);
    els.btnToggleQuickPreview.classList.add('hidden');
    if (appState.quickPreviewOpen) {
      appState.quickPreviewOpen = false;
      appState.quickPreviewPath = null;
      els.quickArtifactDrawer.classList.add('hidden');
    }
    return;
  }

  els.btnToggleQuickPreview.classList.remove('hidden');
  els.btnToggleQuickPreview.textContent = appState.quickPreviewOpen ? '👁 收合快覽' : '👁 快覽';

  for (const file of recent) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'recent-art-chip';
    if (appState.quickPreviewOpen && appState.quickPreviewPath === file.path) {
      chip.classList.add('is-selected');
    }
    const timeStr = formatShortTimeMs(file.mtimeMs);
    chip.textContent = timeStr ? `${file.name} · ${timeStr}` : file.name;
    chip.title = `${file.path} (${formatNumber(file.size)} B)`;
    chip.addEventListener('click', () => {
      if (appState.quickPreviewOpen && appState.quickPreviewPath === file.path) {
        closeQuickArtifactDrawer();
      } else {
        loadQuickArtifactPreview(file.path);
      }
    });
    els.recentArtifactsBar.appendChild(chip);
  }
}

async function loadSnapshotDiff(commitHash) {
  appState.selectedCommitHash = commitHash;
  const convId = appState.inspectedNodeId;
  const flavor = appState.inspectedFlavor;
  if (!convId) return;

  els.snapshotDiffMeta.textContent = `載入快照 Diff: ${commitHash}`;
  els.snapshotDiffBody.textContent = '載入中...';

  const params = new URLSearchParams({ commit: commitHash });
  if (flavor) params.set('flavor', flavor);

  try {
    const data = await fetchJson(
      `/api/conversations/${encodeURIComponent(convId)}/snapshots?${params.toString()}`,
    );
    if (!data.available) {
      els.snapshotDiffMeta.textContent = '無 Git 時光倉庫 (NO_BRAIN_GIT_REPO)';
      els.snapshotDiffBody.textContent = '';
      return;
    }
    els.snapshotDiffMeta.textContent = `🕰 Commit ${data.commitHash}`;
    els.snapshotDiffBody.textContent = data.diffText || '(無差異內容)';
  } catch (err) {
    els.snapshotDiffMeta.textContent = `讀取 Diff 失敗: ${err.message}`;
    els.snapshotDiffBody.textContent = '';
  }
}

async function refreshSnapshots() {
  clearElement(els.snapshotsList);
  const convId = appState.inspectedNodeId;
  const flavor = appState.inspectedFlavor;
  if (!convId) return;

  const params = flavor ? `?flavor=${encodeURIComponent(flavor)}` : '';
  try {
    const data = await fetchJson(
      `/api/conversations/${encodeURIComponent(convId)}/snapshots${params}`,
    );

    if (!data.available) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.textContent = `此對話目前未啟用 Git 時光快照 (${data.reason || 'NO_BRAIN_GIT_REPO'})`;
      els.snapshotsList.appendChild(empty);
      els.snapshotDiffMeta.textContent = '時光快照未啟用 (NO_BRAIN_GIT_REPO)';
      els.snapshotDiffBody.textContent = '';
      return;
    }

    if (!data.commits || data.commits.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.textContent = 'Git 倉庫尚無提交紀錄';
      els.snapshotsList.appendChild(empty);
      return;
    }

    for (const c of data.commits) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-entry-btn';
      if (c.hash === appState.selectedCommitHash) {
        btn.classList.add('is-selected');
      }

      const top = document.createElement('span');
      top.className = 'mono-num';
      top.style.color = '#fbbf24';
      top.textContent = `${c.shortHash} · ${c.subject}`;

      const sub = document.createElement('span');
      sub.className = 'mono-num';
      sub.style.fontSize = '10px';
      sub.style.color = '#98a6c4';
      sub.textContent = `${c.author} · ${formatIsoShort(c.date)}`;

      btn.appendChild(top);
      btn.appendChild(sub);
      btn.addEventListener('click', () => {
        for (const el of els.snapshotsList.querySelectorAll('.list-entry-btn')) {
          el.classList.remove('is-selected');
        }
        btn.classList.add('is-selected');
        loadSnapshotDiff(c.hash);
      });

      li.appendChild(btn);
      els.snapshotsList.appendChild(li);
    }
  } catch (err) {
    els.snapshotDiffMeta.textContent = `讀取快照列表失敗: ${err.message}`;
  }
}

function renderSwarm(swarmObj) {
  clearElement(els.swarmView);
  if (!swarmObj?.available) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = `此對話無 Swarm 蜂群協作目錄 (${swarmObj?.reason || 'NO_SWARM_DIR'})`;
    els.swarmView.appendChild(empty);
    return;
  }

  const sections = [
    { title: '🐝 蜂群設定 (swarm.json)', data: swarmObj.swarm },
    { title: '👥 蜂群成員 (members.json)', data: swarmObj.members },
    { title: '🗺 協作計畫 (plan.json)', data: swarmObj.plan },
    { title: '📋 任務看板 (board.jsonl)', data: swarmObj.board },
  ];

  for (const sec of sections) {
    const card = document.createElement('div');
    card.className = 'swarm-card';
    const h = document.createElement('div');
    h.style.fontWeight = '700';
    h.style.color = '#fbbf24';
    h.textContent = sec.title;
    const pre = document.createElement('pre');
    pre.className = 'tool-detail-pre';
    pre.textContent = JSON.stringify(sec.data ?? null, null, 2);
    card.appendChild(h);
    card.appendChild(pre);
    els.swarmView.appendChild(card);
  }
}

const MATCHED_FIELD_LABELS = Object.freeze({
  title: '標題',
  user_body: '使用者訊息',
  agent_body: '代理回覆',
  preview: '摘要',
  workspace: '工作區',
  project: '專案',
  agent_name: '代理名稱',
  conversation_id: '對話 ID',
});

function matchedFieldZh(field) {
  return MATCHED_FIELD_LABELS[field] || String(field || '內容');
}

function appendHighlightedSnippet(container, snippetText) {
  const text = String(snippetText || '');
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('[[', cursor);
    if (start === -1) {
      container.appendChild(document.createTextNode(text.slice(cursor)));
      break;
    }
    if (start > cursor) {
      container.appendChild(document.createTextNode(text.slice(cursor, start)));
    }
    const end = text.indexOf(']]', start + 2);
    if (end === -1) {
      container.appendChild(document.createTextNode(text.slice(start)));
      break;
    }
    const mark = document.createElement('mark');
    mark.className = 'fts-hit';
    mark.textContent = text.slice(start + 2, end);
    container.appendChild(mark);
    cursor = end + 2;
  }
}

function renderFtsResults(data) {
  if (!els.ftsResultsList) return;
  clearElement(els.ftsResultsList);

  const results = Array.isArray(data?.results) ? data.results : [];
  if (!data?.query || !String(data.query).trim()) {
    els.ftsEngineBadge.textContent = '● 待命中';
    els.ftsEngineBadge.className = 'status-pill';
    els.ftsResultSummary.textContent = '請輸入關鍵字開始搜尋';
    return;
  }

  if (data.usedFts) {
    els.ftsEngineBadge.textContent = '⚡ FTS5 索引命中';
    els.ftsEngineBadge.className = 'status-pill status-live';
  } else {
    els.ftsEngineBadge.textContent = '🔎 摘要模糊比對 (Fallback)';
    els.ftsEngineBadge.className = 'status-pill status-connecting';
  }

  els.ftsResultSummary.textContent = `共 ${formatNumber(data.total ?? results.length)} 筆結果`;

  if (results.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '查無符合條件的對話內容';
    els.ftsResultsList.appendChild(empty);
    return;
  }

  for (const item of results) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'fts-result-card';

    const head = document.createElement('div');
    head.className = 'fts-result-head';

    const titleEl = document.createElement('span');
    titleEl.className = 'fts-result-title';
    titleEl.textContent = item.title || item.conversation_id.slice(0, 12);

    const badges = document.createElement('div');
    badges.className = 'fts-result-badges mono-num';

    const flavorTag = document.createElement('span');
    flavorTag.className = 'flavor-tag';
    flavorTag.textContent = item.flavor;

    const fieldTag = document.createElement('span');
    fieldTag.className = 'fts-field-tag';
    fieldTag.textContent = `命中: ${matchedFieldZh(item.matchedField)}`;

    const metaSpan = document.createElement('span');
    metaSpan.textContent = `${formatNumber(item.step_count)} 步 · ${formatIsoShort(item.last_modified_time)}`;

    badges.appendChild(flavorTag);
    badges.appendChild(fieldTag);
    badges.appendChild(metaSpan);

    head.appendChild(titleEl);
    head.appendChild(badges);
    card.appendChild(head);

    if (item.snippet) {
      const snipEl = document.createElement('div');
      snipEl.className = 'fts-snippet';
      appendHighlightedSnippet(snipEl, item.snippet);
      card.appendChild(snipEl);
    }

    card.addEventListener('click', () => {
      sfx.playSelectCue();
      selectQuest(item.conversation_id, item.flavor);
      switchTab('transcript');
    });

    els.ftsResultsList.appendChild(card);
  }
}

async function runFtsSearch() {
  if (!els.ftsSearchInput) return;
  const q = els.ftsSearchInput.value.trim();
  if (!q) {
    renderFtsResults({ query: '', usedFts: false, total: 0, results: [] });
    return;
  }

  const params = new URLSearchParams({ q, limit: '50' });
  if (els.ftsFlavorFilter?.value) {
    params.set('flavor', els.ftsFlavorFilter.value);
  }
  if (els.ftsIncludeSubagents) {
    params.set('includeSubagents', els.ftsIncludeSubagents.checked ? 'true' : 'false');
  }

  els.ftsEngineBadge.textContent = '● 檢索中...';
  els.ftsEngineBadge.className = 'status-pill status-connecting';

  try {
    const data = await fetchJson(`/api/search?${params.toString()}`);
    renderFtsResults(data);
  } catch (err) {
    els.ftsEngineBadge.textContent = '● 檢索失敗';
    els.ftsEngineBadge.className = 'status-pill status-offline';
    els.ftsResultSummary.textContent = err.message || '查詢失敗';
  }
}

const FAMILY_LABELS = Object.freeze({
  gemini: 'Gemini 家族',
  claude: 'Claude 家族',
  openai: 'OpenAI 家族',
});

function createStatsTable(headers, rowsBuilder) {
  const wrap = document.createElement('div');
  wrap.className = 'stats-table-wrap';
  const table = document.createElement('table');
  table.className = 'stats-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const h of headers) {
    const th = document.createElement('th');
    if (h.num) th.className = 'num';
    th.textContent = h.label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  rowsBuilder(tbody);
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function appendTextCell(tr, text, className = '') {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  tr.appendChild(td);
  return td;
}

function renderTokenStats(data) {
  if (!els.statsView) return;
  clearElement(els.statsView);

  if (!data || !data.totals) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '尚無統計資料';
    els.statsView.appendChild(empty);
    return;
  }

  const t = data.totals;
  if (els.statsCacheTelemetry) {
    els.statsCacheTelemetry.textContent =
      `快取命中 ${formatNumber(data.cacheHits)} / 未命中 ${formatNumber(data.cacheMisses)} · 更新於 ${formatIsoShort(data.generatedAt)}`;
  }

  // 1. KPI Cards
  const kpiGrid = document.createElement('div');
  kpiGrid.className = 'stats-kpi-grid';
  const kpis = [
    {
      label: '對話 / 軌跡檔數',
      value: `${formatNumber(t.conversations)} / ${formatNumber(t.transcripts)}`,
      sub: '資料庫總數 / 含 transcript',
    },
    {
      label: '總推論步數 (Planner)',
      value: formatNumber(t.plannerSteps),
      sub: '已摺疊 Rewind 無效步驟',
    },
    {
      label: '總消耗 Tokens',
      value: formatNumber(t.totalTokens),
      sub: `Prompt ${formatNumber(t.promptTokens)}`,
    },
    {
      label: 'Cache 讀取 Tokens',
      value: formatNumber(t.cacheReadTokens),
      sub: `整體命中率 ${formatPercent(t.overallCacheHitRatio)}`,
    },
    {
      label: '新輸入 Tokens',
      value: formatNumber(t.uncachedInputTokens),
      sub: 'Uncached Input',
    },
    {
      label: '輸出 Tokens',
      value: formatNumber(t.outputTokens),
      sub: 'Output Tokens',
    },
  ];
  for (const kpi of kpis) {
    const card = document.createElement('div');
    card.className = 'stats-kpi-card';
    const l = document.createElement('div');
    l.className = 'stats-kpi-label';
    l.textContent = kpi.label;
    const v = document.createElement('div');
    v.className = 'stats-kpi-value mono-num';
    v.textContent = kpi.value;
    const s = document.createElement('div');
    s.className = 'stats-kpi-sub mono-num';
    s.textContent = kpi.sub;
    card.appendChild(l);
    card.appendChild(v);
    card.appendChild(s);
    kpiGrid.appendChild(card);
  }
  els.statsView.appendChild(kpiGrid);

  // 2. Family Table
  const famSec = document.createElement('section');
  famSec.className = 'stats-section-card';
  const famTitle = document.createElement('h3');
  famTitle.className = 'stats-section-title';
  famTitle.textContent = '🧬 模型家族用量總覽';
  famSec.appendChild(famTitle);

  const famTable = createStatsTable(
    [
      { label: '模型家族' },
      { label: '對話數', num: true },
      { label: '步數', num: true },
      { label: '新輸入', num: true },
      { label: 'Cache 讀取', num: true },
      { label: '輸出', num: true },
      { label: '總 Tokens', num: true },
      { label: '命中率', num: true },
    ],
    (tbody) => {
      for (const famKey of ['gemini', 'claude', 'openai']) {
        const b = data.byFamily?.[famKey] || {};
        const tr = document.createElement('tr');
        appendTextCell(tr, FAMILY_LABELS[famKey] || famKey);
        appendTextCell(tr, formatNumber(b.conversations), 'num');
        appendTextCell(tr, formatNumber(b.steps), 'num');
        appendTextCell(tr, formatNumber(b.uncachedInputTokens), 'num');
        appendTextCell(tr, formatNumber(b.cacheReadTokens), 'num');
        appendTextCell(tr, formatNumber(b.outputTokens), 'num');
        appendTextCell(tr, formatNumber(b.totalTokens), 'num');
        appendTextCell(tr, formatPercent(b.cacheHitRatio), 'num');
        tbody.appendChild(tr);
      }
    },
  );
  famSec.appendChild(famTable);
  els.statsView.appendChild(famSec);

  // 3. Per-Model Breakdown Table
  const modSec = document.createElement('section');
  modSec.className = 'stats-section-card';
  const modTitle = document.createElement('h3');
  modTitle.className = 'stats-section-title';
  modTitle.textContent = '⚙ 模型明細統計';
  modSec.appendChild(modTitle);

  const models = Array.isArray(data.byModel) ? data.byModel : [];
  if (models.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '尚無模型步數統計資料';
    modSec.appendChild(empty);
  } else {
    const modTable = createStatsTable(
      [
        { label: '模型名稱' },
        { label: '家族' },
        { label: '步數', num: true },
        { label: '新輸入', num: true },
        { label: 'Cache 讀取', num: true },
        { label: '輸出', num: true },
        { label: '總 Tokens', num: true },
        { label: '命中率', num: true },
      ],
      (tbody) => {
        for (const m of models) {
          const tr = document.createElement('tr');
          appendTextCell(tr, m.model || 'unknown', 'mono-num');
          appendTextCell(tr, m.family || 'gemini');
          appendTextCell(tr, formatNumber(m.steps), 'num');
          appendTextCell(tr, formatNumber(m.uncachedInputTokens), 'num');
          appendTextCell(tr, formatNumber(m.cacheReadTokens), 'num');
          appendTextCell(tr, formatNumber(m.outputTokens), 'num');
          appendTextCell(tr, formatNumber(m.totalTokens), 'num');
          appendTextCell(tr, formatPercent(m.cacheHitRatio), 'num');
          tbody.appendChild(tr);
        }
      },
    );
    modSec.appendChild(modTable);
  }
  els.statsView.appendChild(modSec);

  // 4. Top Conversations Ranking
  const topSec = document.createElement('section');
  topSec.className = 'stats-section-card';
  const topTitle = document.createElement('h3');
  topTitle.className = 'stats-section-title';
  topTitle.textContent = '🏆 高 Token 對話 Top 排行（點擊跳轉該對話）';
  topSec.appendChild(topTitle);

  const topList = Array.isArray(data.topConversations) ? data.topConversations : [];
  if (topList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '尚無對話消耗紀錄';
    topSec.appendChild(empty);
  } else {
    const topTable = createStatsTable(
      [
        { label: '#', num: true },
        { label: '對話標題' },
        { label: '來源' },
        { label: '主力模型' },
        { label: '步數', num: true },
        { label: 'Cache 讀取', num: true },
        { label: '新輸入', num: true },
        { label: '輸出', num: true },
        { label: '總 Tokens', num: true },
        { label: '命中率', num: true },
      ],
      (tbody) => {
        topList.forEach((conv, idx) => {
          const tr = document.createElement('tr');
          tr.className = 'stats-top-row';
          tr.title = `${conv.title || conv.conversation_id} (點擊開啟)`;
          appendTextCell(tr, String(idx + 1), 'num');
          appendTextCell(
            tr,
            conv.title || conv.conversation_id.slice(0, 14),
            'stats-conv-title-cell',
          );
          appendTextCell(tr, conv.flavor);
          appendTextCell(tr, conv.primaryModel || '—', 'mono-num');
          appendTextCell(tr, formatNumber(conv.steps), 'num');
          appendTextCell(tr, formatNumber(conv.cacheReadTokens), 'num');
          appendTextCell(tr, formatNumber(conv.uncachedInputTokens), 'num');
          appendTextCell(tr, formatNumber(conv.outputTokens), 'num');
          appendTextCell(tr, formatNumber(conv.totalTokens), 'num');
          appendTextCell(tr, formatPercent(conv.cacheHitRatio), 'num');
          tr.addEventListener('click', () => {
            sfx.playSelectCue();
            selectQuest(conv.conversation_id, conv.flavor);
            switchTab('transcript');
          });
          tbody.appendChild(tr);
        });
      },
    );
    topSec.appendChild(topTable);
  }
  els.statsView.appendChild(topSec);
}

async function loadTokenStats() {
  if (!els.statsView) return;
  const params = new URLSearchParams();
  if (els.statsFlavorFilter?.value) {
    params.set('flavor', els.statsFlavorFilter.value);
  }
  const topN = els.statsTopNSelect?.value || '10';
  params.set('topN', topN);

  if (els.statsCacheTelemetry) {
    els.statsCacheTelemetry.textContent = '統計計算中...';
  }

  try {
    const data = await fetchJson(`/api/stats/tokens?${params.toString()}`);
    appState.statsLoaded = true;
    renderTokenStats(data);
  } catch (err) {
    if (els.statsCacheTelemetry) {
      els.statsCacheTelemetry.textContent = `載入失敗: ${err.message}`;
    }
    clearElement(els.statsView);
    const errBox = document.createElement('div');
    errBox.className = 'empty-state';
    errBox.textContent = `無法載入 Token 與 Cache 統計: ${err.message}`;
    els.statsView.appendChild(errBox);
  }
}

async function refreshActiveConversation({ fromSse = false } = {}) {
  const questId = appState.selectedQuestId;
  const inspectedId = appState.inspectedNodeId || questId;
  if (!questId || !inspectedId) return;

  const questParams = appState.selectedFlavor
    ? `?flavor=${encodeURIComponent(appState.selectedFlavor)}`
    : '';
  const inspectedParams = appState.inspectedFlavor
    ? `?flavor=${encodeURIComponent(appState.inspectedFlavor)}`
    : '';

  const [overview, transcript] = await Promise.all([
    fetchJson(`/api/conversations/${encodeURIComponent(questId)}/overview${questParams}`),
    fetchJson(`/api/conversations/${encodeURIComponent(inspectedId)}/transcript${inspectedParams}`),
  ]);

  appState.overview = overview;
  appState.hierarchy = overview.hierarchy;
  appState.transcriptData = transcript;

  const titleText =
    overview.summary?.title || overview.summary?.preview || questId.slice(0, 12);
  els.activeConvTitle.textContent = titleText;

  const steps = transcript.steps || [];
  const artifactCount = transcript.artifacts?.files?.length || 0;
  const checkpointCount = steps.filter((s) => s.type === 'CHECKPOINT').length;
  const latestToolByNode = extractLatestToolByNode(steps, inspectedId);

  renderSquadTree();
  updateSelectedAgentChip();
  renderHud1C(transcript.metrics1c, transcript.rewindCount);
  renderActivePhase(transcript.activePhase || overview.activePhase);
  stage.setData({
    hierarchy: overview.hierarchy,
    metrics1c: transcript.metrics1c,
    selectedNodeId: inspectedId,
    artifactCount,
    checkpointCount,
    latestToolByNode,
  });

  // Detect new steps for floating pill, FX & SFX
  const newStepsLen = steps.length;
  const latestErrors = steps.filter((s) => s.type === 'ERROR_MESSAGE').length;
  if (fromSse && newStepsLen > appState.lastStepCount) {
    if (!appState.autoFollow) {
      appState.newActionsCount += newStepsLen - appState.lastStepCount;
      updateNewActionsPill();
    }
    if (latestErrors > appState.lastErrorCount) {
      sfx.playErrorCue();
      stage.triggerErrorShock(inspectedId);
    }
    if (checkpointCount > appState.lastCheckpointCount) {
      stage.triggerCheckpointBeam();
    }
  }
  appState.lastErrorCount = latestErrors;
  appState.lastCheckpointCount = checkpointCount;
  appState.lastStepCount = newStepsLen;

  // Compaction >= 90% SFX alert once per compaction level crossing
  if (transcript.metrics1c?.compactionAlert) {
    const alertKey = `${inspectedId}:${Math.floor(transcript.metrics1c.compactionThreshold)}`;
    if (appState.lastCompactionAlertKey !== alertKey) {
      appState.lastCompactionAlertKey = alertKey;
      if (fromSse) sfx.playCompactionAlert();
    }
  } else {
    appState.lastCompactionAlertKey = null;
  }

  // Detect new cross-agent messages -> flying scroll + SFX
  const msgs = transcript.messages?.messages || [];
  const nextMsgIds = new Set(msgs.map((m) => m.id));
  if (fromSse && appState.lastMessageIds.size > 0) {
    for (const m of msgs) {
      if (!appState.lastMessageIds.has(m.id)) {
        stage.triggerScrollFlight(m.sender, m.recipient);
        sfx.playSubagentMessage();
      }
    }
  }
  appState.lastMessageIds = nextMsgIds;

  renderTranscript(transcript.steps || []);
  renderMessages(transcript.messages);
  renderArtifactsList(transcript.artifacts);
  renderRecentArtifactsStrip(transcript.artifacts);
  renderSwarm(transcript.swarm);

  if (appState.activeTab === 'snapshots') {
    await refreshSnapshots();
  }
}

function renderLoadErrorNotice(err, { isSubagent = false, nodeId = '' } = {}) {
  clearElement(els.transcriptList);

  if (isSubagent) {
    const backBanner = document.createElement('div');
    backBanner.className = 'step-card step-system';
    backBanner.style.flexDirection = 'row';
    backBanner.style.justifyContent = 'space-between';
    backBanner.style.alignItems = 'center';

    const label = document.createElement('span');
    label.textContent = `🔎 子代理節點: ${nodeId}`;
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'pixel-btn';
    backBtn.textContent = '↩ 返回主指揮官';
    backBtn.addEventListener('click', () => {
      selectSquadNode(appState.selectedQuestId, appState.selectedFlavor);
    });

    backBanner.appendChild(label);
    backBanner.appendChild(backBtn);
    els.transcriptList.appendChild(backBanner);
  }

  const notice = document.createElement('div');
  notice.className = 'empty-state';
  notice.textContent =
    err?.status === 404
      ? `尚未在本機找到此${isSubagent ? '子代理' : '對話'}的軌跡目錄或資料庫紀錄 (${err.message})`
      : `讀取對話資料失敗: ${err?.message || '未知錯誤'}`;
  els.transcriptList.appendChild(notice);

  renderHud1C(null, 0);
  renderActivePhase(null);
  renderMessages({ available: false, unreadCount: 0, messages: [] });
  renderArtifactsList({ available: false, files: [] });
  renderRecentArtifactsStrip({ available: false, files: [] });
  renderSwarm({ available: false, reason: 'NO_SWARM_DIR' });
}

async function selectSquadNode(nodeId, nodeFlavor) {
  if (!nodeId) return;
  const node = (appState.hierarchy?.nodes || []).find((n) => n.conversationId === nodeId);
  appState.inspectedNodeId = nodeId;
  appState.inspectedFlavor = nodeFlavor || node?.flavor || appState.selectedFlavor;
  appState.lastStepCount = 0;
  appState.newActionsCount = 0;
  updateNewActionsPill();

  renderSquadTree();
  updateSelectedAgentChip();
  stage.setSelectedNode(nodeId);

  try {
    await refreshActiveConversation({ fromSse: false });
  } catch (err) {
    renderLoadErrorNotice(err, {
      isSubagent: nodeId !== appState.selectedQuestId,
      nodeId,
    });
  }
  connectSse();
}

async function selectQuest(conversationId, flavor) {
  appState.selectedQuestId = conversationId;
  appState.selectedFlavor = flavor || null;
  appState.inspectedNodeId = conversationId;
  appState.inspectedFlavor = flavor || null;
  appState.lastStepCount = 0;
  appState.newActionsCount = 0;
  appState.lastMessageIds = new Set();
  appState.selectedArtifactPath = null;
  appState.quickPreviewOpen = false;
  appState.quickPreviewPath = null;
  els.quickArtifactDrawer.classList.add('hidden');
  appState.selectedCommitHash = null;
  updateNewActionsPill();

  renderConversationList();
  try {
    await refreshActiveConversation({ fromSse: false });
  } catch (err) {
    renderLoadErrorNotice(err, { isSubagent: false, nodeId: conversationId });
  }
  connectSse();
}

async function loadConversations() {
  const params = new URLSearchParams();
  if (els.flavorFilter.value) params.set('flavor', els.flavorFilter.value);
  if (els.convSearch.value.trim()) params.set('query', els.convSearch.value.trim());
  params.set('includeSubagents', els.chkShowSubagents.checked ? 'true' : 'false');
  params.set('limit', '200');

  const data = await fetchJson(`/api/conversations?${params.toString()}`);
  appState.conversations = data.conversations || [];
  renderConversationList();

  if (!appState.selectedQuestId && appState.conversations.length > 0) {
    const first = appState.conversations[0];
    await selectQuest(first.conversation_id, first.flavor);
  }
}

function connectSse() {
  if (appState.sseReconnectTimer) {
    clearTimeout(appState.sseReconnectTimer);
    appState.sseReconnectTimer = null;
  }
  if (appState.eventSource) {
    appState.eventSource.close();
    appState.eventSource = null;
  }

  const params = new URLSearchParams();
  if (appState.inspectedFlavor) params.set('flavor', appState.inspectedFlavor);
  if (appState.inspectedNodeId) params.set('conversationId', appState.inspectedNodeId);
  const qs = params.toString();
  const url = qs ? `/api/events?${qs}` : '/api/events';

  const es = new EventSource(url);
  appState.eventSource = es;

  es.addEventListener('ready', () => {
    els.connBadge.textContent = '● 即時連線 (SSE)';
    els.connBadge.className = 'status-pill status-live';
  });

  es.addEventListener('db_changed', () => {
    loadConversations().catch(() => {});
    refreshActiveConversation({ fromSse: true }).catch(() => {});
  });

  const handleConvChange = () => {
    refreshActiveConversation({ fromSse: true }).catch(() => {});
  };
  es.addEventListener('transcript_changed', handleConvChange);
  es.addEventListener('messages_changed', handleConvChange);
  es.addEventListener('subagents_changed', handleConvChange);

  es.onerror = () => {
    els.connBadge.textContent = '● 重連中...';
    els.connBadge.className = 'status-pill status-offline';
    es.close();
    appState.eventSource = null;
    appState.sseReconnectTimer = setTimeout(connectSse, 3000);
  };
}

function switchTab(tabName) {
  appState.activeTab = tabName;
  for (const btn of els.tabButtons) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const pane of els.tabPanes) {
    pane.classList.toggle('is-active', pane.id === `tab-${tabName}`);
  }
  if (tabName === 'snapshots') {
    refreshSnapshots().catch(() => {});
  } else if (tabName === 'stats' && !appState.statsLoaded) {
    loadTokenStats().catch(() => {});
  }
}

function toggleStage() {
  appState.stageCollapsed = !appState.stageCollapsed;
  writeBoolStorage(STORAGE_KEYS.stageCollapsed, appState.stageCollapsed);
  syncLayoutPreferences();
}

function toggleLifeMode() {
  appState.lifeMode = !appState.lifeMode;
  writeBoolStorage(STORAGE_KEYS.lifeMode, appState.lifeMode);
  stage.setLifeMode(appState.lifeMode);
  syncLayoutPreferences();
}

function toggleAutoFollow() {
  appState.autoFollow = !appState.autoFollow;
  writeBoolStorage(STORAGE_KEYS.autoFollow, appState.autoFollow);
  syncLayoutPreferences();
  if (appState.autoFollow) {
    scrollToTranscriptBottom();
  } else {
    updateNewActionsPill();
  }
}

function toggleMuteSfx() {
  sfx.toggleMute();
  syncLayoutPreferences();
}

function toggleSidebar() {
  appState.sidebarCollapsed = !appState.sidebarCollapsed;
  writeBoolStorage(STORAGE_KEYS.sidebarCollapsed, appState.sidebarCollapsed);
  syncLayoutPreferences();
}

// Event bindings
els.btnToggleStage.addEventListener('click', toggleStage);
if (els.btnToggleLife) {
  els.btnToggleLife.addEventListener('click', toggleLifeMode);
}
els.btnToggleFollow.addEventListener('click', toggleAutoFollow);
els.btnToggleSfx.addEventListener('click', toggleMuteSfx);
els.btnToggleSidebar.addEventListener('click', toggleSidebar);
els.drawerBackdrop.addEventListener('click', () => {
  appState.sidebarCollapsed = true;
  writeBoolStorage(STORAGE_KEYS.sidebarCollapsed, true);
  syncLayoutPreferences();
});

els.btnRefreshNow.addEventListener('click', () => {
  loadConversations().catch(() => {});
  refreshActiveConversation({ fromSse: false }).catch(() => {});
});

els.btnNewActionsPill.addEventListener('click', () => {
  appState.autoFollow = true;
  writeBoolStorage(STORAGE_KEYS.autoFollow, true);
  syncLayoutPreferences();
  scrollToTranscriptBottom();
});

els.transcriptScroll.addEventListener('scroll', () => {
  const el = els.transcriptScroll;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
  if (!atBottom && appState.autoFollow) {
    appState.autoFollow = false;
    writeBoolStorage(STORAGE_KEYS.autoFollow, false);
    syncLayoutPreferences();
    updateNewActionsPill();
  } else if (atBottom && !appState.autoFollow) {
    appState.autoFollow = true;
    writeBoolStorage(STORAGE_KEYS.autoFollow, true);
    syncLayoutPreferences();
    appState.newActionsCount = 0;
    updateNewActionsPill();
  }
});

for (const btn of els.tabButtons) {
  btn.addEventListener('click', () => {
    switchTab(btn.dataset.tab);
  });
}

els.btnJumpLatestStep.addEventListener('click', () => {
  switchTab('transcript');
  const latestCard = els.transcriptList.querySelector('.step-card.is-latest-active');
  if (latestCard) {
    latestCard.scrollIntoView({ behavior: 'smooth', block: 'end' });
    latestCard.classList.add('is-flash-highlight');
    setTimeout(() => latestCard.classList.remove('is-flash-highlight'), 1100);
  }
});

els.btnToggleQuickPreview.addEventListener('click', () => {
  if (appState.quickPreviewOpen) {
    closeQuickArtifactDrawer();
    return;
  }
  const recent = getRecentArtifacts(appState.transcriptData?.artifacts);
  const target = appState.quickPreviewPath || recent[0]?.path;
  if (target) {
    loadQuickArtifactPreview(target);
  }
});

els.btnCloseQuickPreview.addEventListener('click', closeQuickArtifactDrawer);

els.btnOpenInArtifacts.addEventListener('click', () => {
  if (!appState.quickPreviewPath) return;
  switchTab('artifacts');
  loadArtifactPreview(appState.quickPreviewPath);
});

let searchDebounce = null;
els.flavorFilter.addEventListener('change', () => {
  loadConversations().catch(() => {});
});
els.chkShowSubagents.addEventListener('change', () => {
  loadConversations().catch(() => {});
});
els.convSearch.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    loadConversations().catch(() => {});
  }, 180);
});

let ftsDebounce = null;
if (els.ftsSearchInput) {
  els.ftsSearchInput.addEventListener('input', () => {
    clearTimeout(ftsDebounce);
    ftsDebounce = setTimeout(() => {
      runFtsSearch().catch(() => {});
    }, 220);
  });
  els.ftsSearchInput.addEventListener('keydown', (evt) => {
    if (evt.key === 'Enter') {
      evt.preventDefault();
      clearTimeout(ftsDebounce);
      runFtsSearch().catch(() => {});
    }
  });
}
if (els.btnFtsSearch) {
  els.btnFtsSearch.addEventListener('click', () => {
    runFtsSearch().catch(() => {});
  });
}
if (els.ftsFlavorFilter) {
  els.ftsFlavorFilter.addEventListener('change', () => {
    if (els.ftsSearchInput?.value.trim()) {
      runFtsSearch().catch(() => {});
    }
  });
}
if (els.ftsIncludeSubagents) {
  els.ftsIncludeSubagents.addEventListener('change', () => {
    if (els.ftsSearchInput?.value.trim()) {
      runFtsSearch().catch(() => {});
    }
  });
}

if (els.btnRefreshStats) {
  els.btnRefreshStats.addEventListener('click', () => {
    loadTokenStats().catch(() => {});
  });
}
if (els.statsFlavorFilter) {
  els.statsFlavorFilter.addEventListener('change', () => {
    loadTokenStats().catch(() => {});
  });
}
if (els.statsTopNSelect) {
  els.statsTopNSelect.addEventListener('change', () => {
    loadTokenStats().catch(() => {});
  });
}

window.addEventListener('resize', syncLayoutPreferences);

document.addEventListener('keydown', (evt) => {
  if (!evt.altKey || evt.ctrlKey || evt.metaKey) return;
  const key = evt.key.toLowerCase();
  if (key === 'c') {
    evt.preventDefault();
    toggleStage();
  } else if (key === 'l') {
    evt.preventDefault();
    toggleLifeMode();
  } else if (key === 'f') {
    evt.preventDefault();
    toggleAutoFollow();
  } else if (key === 'm') {
    evt.preventDefault();
    toggleMuteSfx();
  } else if (key === 's') {
    evt.preventDefault();
    toggleSidebar();
  }
});

// 1s HUD countdown ticker (pauses when tab is hidden)
setInterval(() => {
  if (document.visibilityState === 'hidden') return;
  renderCacheCountdown();
}, 1000);

// Boot
syncLayoutPreferences();
loadConversations()
  .then(() => {
    connectSse();
  })
  .catch((err) => {
    els.connBadge.textContent = `● 啟動異常: ${err.message}`;
    els.connBadge.className = 'status-pill status-offline';
  });
