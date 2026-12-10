// 16x16 Procedural Pixel Sprites & Campfire Stage (Zero external assets)
import {
  buildActionFrames,
  createActorAnimator,
  createRoamingSim,
  FRAMES_PER_ACTION,
} from './stage-anim.js';
import {
  STAGE_HEIGHT,
  getSkyTheme,
  classifyToolBadge,
  computeCampPropsLayout,
  drawSkyLayer,
  drawMountainsAndForest,
  drawCampProps,
  drawStoneCampfire,
  drawToolIcon8,
  drawSaveBeamFx,
  drawErrorBoltFx,
  drawSparkBurst,
} from './stage-scenery.js';

const SPRITE_GRIDS = {
  commander: [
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
  ],
  paladin: [
    '......WWWW......',
    '.....SSSSSS.....',
    '....SSYYYYSS....',
    '....SSKKKKSS....',
    '....SSSSSSSS....',
    '...SSSSSSSSSS...',
    '..GGSSSSSSSSGG..',
    '..GGSSYYYYSSGG..',
    '..GG.SSSSSS.WW..',
    '..GG.SSSSSS.WW..',
    '.....SSSSSS.....',
    '.....SS..SS.....',
    '.....SS..SS.....',
    '....DDD..DDD....',
    '................',
    '................',
  ],
  scholar: [
    '.....PPPPPP.....',
    '....PPPPPPPP....',
    '...PPPPPPPPPP...',
    '....SSSSSSSS....',
    '....SSKKSSKK....',
    '....SSSSSSSS....',
    '....PPPPPPPP....',
    '...PPPPYYPPPP...',
    '...PPP.PP.PPP...',
    '..WW..PPPP..PP..',
    '..WW..PPPP..PP..',
    '......PPPP......',
    '.....PP..PP.....',
    '....DDD..DDD....',
    '................',
    '................',
  ],
  scout: [
    '.....GGGGGG.....',
    '....GGGGGGGG....',
    '...GGGGGGGGGG...',
    '....SSSSSSSS....',
    '....SSKKSSKK....',
    '....SSSSSSSS....',
    '...GGGGGGGGGG...',
    '..GGGGYYYYGGGG..',
    '..GG..GGGG..CC..',
    '..GG..GGGG..CC..',
    '......GGGG......',
    '.....GG..GG.....',
    '.....GG..GG.....',
    '....DDD..DDD....',
    '................',
    '................',
  ],
  assassin: [
    '.....DDDDDD.....',
    '....DDDDDDDD....',
    '....DDKKKKDD....',
    '....DDRRRRDD....',
    '....DDRRRRDD....',
    '...DDDDDDDDDD...',
    '..WWDDDDDDDDWW..',
    '..WW.DDDDRR.WW..',
    '.....DDDDDD.....',
    '.....DD..DD.....',
    '.....DD..DD.....',
    '....KKK..KKK....',
    '................',
    '................',
    '................',
    '................',
  ],
  sapper: [
    '.....OOOOOO.....',
    '....OOOOOOOO....',
    '...OOCCCCCCOO...',
    '....SSSSSSSS....',
    '....SSKKSSKK....',
    '....SSSSSSSS....',
    '...OOOOOOOOOO...',
    '..GGGGYYYYGGGG..',
    '..GG..OOOO..SS..',
    '..GG..OOOO..SS..',
    '......OOOO......',
    '.....OO..OO.....',
    '.....OO..OO.....',
    '....DDD..DDD....',
    '................',
    '................',
  ],
};

const PALETTE = {
  Y: '#fbbf24', // Gold
  W: '#f8fafc', // White / Silver Highlight
  S: '#e2c4a0', // Skin / Steel
  K: '#0f172a', // Dark outline / Eyes
  B: '#3b82f6', // Royal Blue
  R: '#ef4444', // Crimson
  D: '#334155', // Dark Slate Boots
  G: '#22c55e', // Emerald / Shield
  P: '#8b5cf6', // Scholar Violet
  C: '#22d3ee', // Cyan Goggles / Spyglass
  O: '#f59e0b', // Sapper Amber
};

const KILLED_PALETTE = {
  Y: '#78716c',
  W: '#a8a29e',
  S: '#78716c',
  K: '#1c1917',
  B: '#57534e',
  R: '#57534e',
  D: '#292524',
  G: '#57534e',
  P: '#57534e',
  C: '#78716c',
  O: '#78716c',
};

const ROLE_FRAMES = Object.fromEntries(
  Object.entries(SPRITE_GRIDS).map(([role, grid]) => [role, buildActionFrames(grid)]),
);

const ROLE_DOT_COLORS = {
  commander: PALETTE.B,
  paladin: PALETTE.G,
  scholar: PALETTE.P,
  scout: PALETTE.G,
  assassin: PALETTE.R,
  sapper: PALETTE.O,
};

export function classifySpriteRole(node, isRoot = false) {
  if (isRoot) return 'commander';
  const text = `${node?.role || ''} ${node?.typeName || ''} ${node?.agent_name || ''}`.toLowerCase();
  if (/verifier|vv-auditor|audit/.test(text)) return 'paladin';
  if (/research|spec_miner|interviewer|doc/.test(text)) return 'scholar';
  if (/browser|scout|explorer/.test(text)) return 'scout';
  if (/red-team|assassin|security/.test(text)) return 'assassin';
  return 'sapper';
}

export function classifyNodeState(node) {
  if (!node) return 'IDLE';
  if (node.killed || node.state === 'SUBAGENT_STATE_KILLED') return 'KILLED';
  if (
    node.status === 'CASCADE_RUN_STATUS_RUNNING' ||
    node.not_fully_idle ||
    node.state === 'SUBAGENT_STATE_RUNNING'
  ) {
    return 'RUNNING';
  }
  return 'IDLE';
}

function drawSprite16(ctx, grid, x, y, pixelSize, isKilled) {
  const pal = isKilled ? KILLED_PALETTE : PALETTE;
  for (let row = 0; row < grid.length; row++) {
    const line = grid[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      ctx.fillStyle = pal[ch] || '#cbd5e1';
      ctx.fillRect(x + col * pixelSize, y + row * pixelSize, pixelSize, pixelSize);
    }
  }
}

const CAMPFIRE_CLEARANCE = 76;
const MIN_SLOT_PITCH = 110;
const MAX_SLOT_PITCH = 132;
const SIDE_PAD = 64;

export function formatStageLabel(displayName, conversationId) {
  const raw = typeof displayName === 'string' ? displayName.trim() : '';
  if (raw) {
    const stripped = raw.replace(/\s*\([^)]*\)\s*$/, '').trim();
    return stripped || raw;
  }
  return String(conversationId || '').slice(0, 8);
}

export function computeStageLayout(nodes, rootId, containerWidth = 960, height = STAGE_HEIGHT) {
  const list = Array.isArray(nodes) ? nodes : [];
  const baseWidth = Math.max(720, Math.floor(Number(containerWidth) || 960));

  if (!list.length) {
    return {
      stageWidth: baseWidth,
      stageHeight: height,
      campX: Math.floor(baseWidth / 2),
      campY: Math.floor(height * 0.68),
      slotPitch: MIN_SLOT_PITCH,
      positions: new Map(),
    };
  }

  const rootNode = list.find((n) => n.conversationId === rootId) || list[0];
  const stateRank = (n) => {
    const s = classifyNodeState(n);
    return s === 'RUNNING' ? 0 : s === 'IDLE' ? 1 : 2;
  };
  const others = list
    .filter((n) => n.conversationId !== rootNode.conversationId)
    .map((node, index) => ({ node, index, rank: stateRank(node) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((entry) => entry.node);

  const leftNodes = [rootNode];
  const rightNodes = [];
  for (const node of others) {
    if (rightNodes.length <= leftNodes.length) {
      rightNodes.push(node);
    } else {
      leftNodes.push(node);
    }
  }

  const maxSideCount = Math.max(leftNodes.length, rightNodes.length, 1);
  const minHalfWidth = CAMPFIRE_CLEARANCE + (maxSideCount - 1) * MIN_SLOT_PITCH + SIDE_PAD;
  const stageWidth = Math.max(baseWidth, minHalfWidth * 2);
  const actualPitch =
    maxSideCount > 1
      ? Math.min(
          MAX_SLOT_PITCH,
          Math.max(
            MIN_SLOT_PITCH,
            Math.floor((stageWidth / 2 - CAMPFIRE_CLEARANCE - SIDE_PAD) / (maxSideCount - 1)),
          ),
        )
      : MIN_SLOT_PITCH;

  const campX = Math.floor(stageWidth / 2);
  const campY = Math.floor(height * 0.68);
  const positions = new Map();

  for (let i = 0; i < leftNodes.length; i++) {
    positions.set(leftNodes[i].conversationId, {
      x: Math.round(campX - CAMPFIRE_CLEARANCE - i * actualPitch),
      y: campY - 8 + (i % 2) * 10,
      isRoot: i === 0,
    });
  }

  for (let i = 0; i < rightNodes.length; i++) {
    positions.set(rightNodes[i].conversationId, {
      x: Math.round(campX + CAMPFIRE_CLEARANCE + i * actualPitch),
      y: campY - 8 + (i % 2) * 10,
      isRoot: false,
    });
  }

  return {
    stageWidth,
    stageHeight: height,
    campX,
    campY,
    slotPitch: actualPitch,
    positions,
  };
}

function fitLabel(ctx, text, maxWidth) {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

export function createPixelStage(canvas, { onSelectNode, onInteractProp, lifeMode = true } = {}) {
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  let nodes = [];
  let rootId = null;
  let selectedId = null;
  let hoveredId = null;
  let hoveredPropId = null;
  let lastAutoScrolledId = null;
  let cacheTier = 'cold';
  let artifactCount = 0;
  let checkpointCount = 0;
  let latestMetrics1c = null;
  let latestToolByNode = new Map();
  let collapsed = false;
  let lifeModeEnabled = Boolean(lifeMode);
  let initialLoadDone = false;
  let rafId = null;
  let tick = 0;
  let lastFrameTs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  let hitBoxes = []; // { id, x, y, w, h }
  let propHitBoxes = [];
  let containerWidth = canvas.parentElement?.clientWidth || canvas.width || 960;
  let currentLayout = computeStageLayout(nodes, rootId, containerWidth, STAGE_HEIGHT);
  let renderPositions = new Map();
  let saveBeam = null;
  let campfireToast = null;
  const errorShocks = new Map();
  const stokeSparks = [];
  const animators = new Map();
  const flyingScrolls = []; // { fromId, toId, progress }
  const roam = createRoamingSim({
    seed: 7,
    width: containerWidth,
    height: STAGE_HEIGHT,
    groundTop: Math.floor(STAGE_HEIGHT * 0.57),
    groundBottom: Math.floor(STAGE_HEIGHT * 0.84),
  });
  roam.setLifeMode(lifeModeEnabled);

  function syncCanvasSize(layout) {
    if (canvas.width !== layout.stageWidth) {
      canvas.width = layout.stageWidth;
      canvas.style.width = `${layout.stageWidth}px`;
    }
    if (canvas.height !== layout.stageHeight) {
      canvas.height = layout.stageHeight;
      canvas.style.height = `${layout.stageHeight}px`;
    }
  }

  function syncActorsToLayout(layout, isFirstBatch) {
    const activeIds = new Set(nodes.map((n) => n.conversationId));
    for (const id of animators.keys()) {
      if (!activeIds.has(id)) {
        animators.delete(id);
      }
    }

    const roamList = [];
    for (const node of nodes) {
      const id = node.conversationId;
      const slot = layout.positions.get(id);
      if (!slot) continue;
      const state = classifyNodeState(node);
      let anim = animators.get(id);
      if (!anim) {
        const spawnFromX = isFirstBatch ? null : slot.x < layout.campX ? -30 : layout.stageWidth + 30;
        anim = createActorAnimator({
          id,
          initialState: state,
          spawnFromX,
          slotX: slot.x,
          slotY: slot.y,
        });
        animators.set(id, anim);
      }
      const snap = anim.snapshot;
      roamList.push({ id, homeX: slot.x, homeY: slot.y, x: snap.x, y: snap.y });
    }

    roam.setBounds(
      layout.stageWidth,
      layout.stageHeight,
      Math.floor(layout.stageHeight * 0.57),
      Math.floor(layout.stageHeight * 0.84),
    );
    roam.syncActors(roamList);
    roam.setPinned(lifeModeEnabled ? selectedId : null);
  }

  function refreshLayout() {
    const prevWidth = currentLayout?.stageWidth;
    if (canvas.parentElement && canvas.parentElement.clientWidth > 0) {
      containerWidth = canvas.parentElement.clientWidth;
    }
    currentLayout = computeStageLayout(nodes, rootId, containerWidth, STAGE_HEIGHT);
    syncCanvasSize(currentLayout);
    if (prevWidth !== currentLayout.stageWidth && nodes.length > 0) {
      syncActorsToLayout(currentLayout, true);
    }
    return currentLayout;
  }

  function ensureSelectedVisible(layout) {
    const wrap = canvas.parentElement;
    if (!wrap || !selectedId || wrap.scrollWidth <= wrap.clientWidth) return;
    const pos = renderPositions.get(selectedId) || layout.positions.get(selectedId);
    if (!pos) return;
    const margin = 76;
    const viewLeft = wrap.scrollLeft;
    const viewRight = viewLeft + wrap.clientWidth;
    if (pos.x - margin < viewLeft || pos.x + margin > viewRight) {
      const targetLeft = Math.max(0, Math.round(pos.x - wrap.clientWidth / 2));
      if (typeof wrap.scrollTo === 'function') {
        wrap.scrollTo({ left: targetLeft, behavior: 'smooth' });
      } else {
        wrap.scrollLeft = targetLeft;
      }
    }
  }

  function drawChatBubble(text, cx, topY) {
    if (!text) return;
    ctx.font = '10px "Microsoft JhengHei UI", sans-serif';
    const bw = Math.max(18, Math.ceil(ctx.measureText(text).width) + 10);
    const bh = 15;
    const bx = Math.round(cx - bw / 2);
    const by = Math.round(topY - bh);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    // Tail pixel
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(cx - 2, by + bh, 4, 2);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - 1, by + bh + 2, 2, 1);

    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.fillText(text, cx, by + 11);
  }

  function updateFxTimers(dt) {
    if (saveBeam) {
      saveBeam.progress += dt / 1400;
      if (saveBeam.progress >= 1) saveBeam = null;
    }
    for (const [id, shock] of errorShocks.entries()) {
      shock.progress += dt / 750;
      if (shock.progress >= 1) errorShocks.delete(id);
    }
    for (let i = stokeSparks.length - 1; i >= 0; i--) {
      const sp = stokeSparks[i];
      sp.x += sp.vx * (dt / 16);
      sp.y += sp.vy * (dt / 16);
      sp.vy += 0.04 * (dt / 16);
      sp.life -= dt / 900;
      if (sp.life <= 0) stokeSparks.splice(i, 1);
    }
    if (campfireToast) {
      campfireToast.remainingMs -= dt;
      if (campfireToast.remainingMs <= 0) campfireToast = null;
    }
  }

  function renderFrame(dt = 0) {
    updateFxTimers(dt);
    const layout = refreshLayout();
    const w = layout.stageWidth;
    const h = layout.stageHeight;
    ctx.imageSmoothingEnabled = false;

    const { campX, campY, positions } = layout;
    const activeCount = nodes.filter((n) => classifyNodeState(n) === 'RUNNING').length;
    const skyTheme = getSkyTheme(new Date().getHours(), {
      compactionRatio: latestMetrics1c?.compactionRatio || 0,
      overflow: Boolean(latestMetrics1c?.overflow),
    });
    const propsLayout = computeCampPropsLayout(w, h, campX, campY);
    propHitBoxes = propsLayout.props;

    // Layer 0: Sky + Stars/Clouds/Fireflies
    drawSkyLayer(ctx, w, h, propsLayout.horizonY, skyTheme, tick);
    // Layer 1: Distant Mountains, Pine Forest, Fence, Banner & Grass Clearing
    drawMountainsAndForest(ctx, w, h, propsLayout.horizonY, skyTheme, tick, activeCount);
    // Layer 2: Interactive Camp Props (Tent, Artifacts Board, Save Obelisk)
    drawCampProps(ctx, propsLayout, {
      artifactCount,
      checkpointCount,
      hoveredPropId: hoveredId ? null : hoveredPropId,
      tick,
      activeCount,
    });
    // Layer 3: Stone Campfire Ring & Stoke Sparks
    drawStoneCampfire(ctx, campX, campY, cacheTier, tick, {
      overflow: Boolean(latestMetrics1c?.overflow),
      hovered: !hoveredId && hoveredPropId === 'campfire',
    });
    drawSparkBurst(ctx, stokeSparks);

    const usingRoam = lifeModeEnabled || !roam.allHome();
    roam.setPinned(lifeModeEnabled ? selectedId : null);

    let roamMap = null;
    if (usingRoam && nodes.length > 0) {
      const roamStates = roam.step(dt);
      roamMap = new Map(roamStates.map((r) => [r.id, r]));
    }

    const drawList = [];
    renderPositions = new Map();

    for (const node of nodes) {
      const id = node.conversationId;
      const slot = positions.get(id);
      if (!slot) continue;
      let anim = animators.get(id);
      if (!anim) {
        anim = createActorAnimator({
          id,
          initialState: classifyNodeState(node),
          spawnFromX: null,
          slotX: slot.x,
          slotY: slot.y,
        });
        animators.set(id, anim);
      }

      const state = classifyNodeState(node);
      let bubble = null;

      if (usingRoam && roamMap && roamMap.has(id)) {
        const r = roamMap.get(id);
        bubble = r.bubble;
        if (r.moving) {
          anim.forceAction('walk');
        } else if (state === 'RUNNING') {
          anim.forceAction('cast');
        } else if (state === 'KILLED') {
          anim.forceAction('retire');
        } else {
          anim.forceAction('idle');
        }
        anim.setPosition(r.x, r.y, r.facing);
        anim.update(dt, { state, slotX: slot.x, slotY: slot.y });
      } else {
        anim.forceAction(null);
        anim.update(dt, { state, slotX: slot.x, slotY: slot.y });
      }

      const snap = anim.snapshot;
      const pos = { x: snap.x, y: snap.y, isRoot: slot.isRoot };
      renderPositions.set(id, pos);
      drawList.push({ node, pos, snap, state, bubble });
    }

    drawList.sort((a, b) => a.pos.y - b.pos.y);

    hitBoxes = [];
    const pixelSize = 2.5;
    const spritePx = Math.round(16 * pixelSize);
    const maxLabelWidth = 96;
    let hoveredNode = null;

    for (const { node, pos, snap, state, bubble } of drawList) {
      const roleKind = classifySpriteRole(node, pos.isRoot);
      const actionFrames = ROLE_FRAMES[roleKind] || ROLE_FRAMES.sapper;
      const frames = actionFrames[snap.action] || actionFrames.idle;
      const grid = frames[snap.frame % FRAMES_PER_ACTION] || frames[0];

      const isSelected = node.conversationId === selectedId;
      const isHovered = node.conversationId === hoveredId;
      if (isHovered) hoveredNode = { node, state };

      const shock = errorShocks.get(node.conversationId);
      const shakeX = shock ? Math.round(Math.sin(shock.progress * Math.PI * 10) * 2.5) : 0;
      const drawX = Math.round(pos.x - spritePx / 2 + shakeX);
      const drawY = Math.round(pos.y - spritePx / 2);

      // Shadow
      ctx.fillStyle = `rgba(0, 0, 0, ${(0.45 * snap.alpha).toFixed(2)})`;
      ctx.fillRect(drawX + 6, Math.round(pos.y + spritePx / 2 - 2), spritePx - 12, 4);

      // Hover or selection highlight
      if (isSelected) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(drawX - 4, drawY - 4, spritePx + 8, spritePx + 8);
      } else if (isHovered) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(drawX - 4, drawY - 4, spritePx + 8, spritePx + 8);
      }

      ctx.save();
      ctx.globalAlpha = snap.alpha;
      if (snap.facing === -1) {
        ctx.translate(drawX + spritePx, 0);
        ctx.scale(-1, 1);
        drawSprite16(ctx, grid, 0, drawY, pixelSize, state === 'KILLED');
      } else {
        drawSprite16(ctx, grid, drawX, drawY, pixelSize, state === 'KILLED');
      }
      ctx.restore();

      // Floating 8x8 pixel tool badge when running or selected
      const toolName = latestToolByNode.get(node.conversationId);
      if (toolName && (state === 'RUNNING' || isSelected)) {
        const toolBadge = classifyToolBadge(toolName);
        const bobTool = Math.round(Math.sin(tick * 0.14) * 2);
        drawToolIcon8(ctx, toolBadge, drawX + spritePx + 4, drawY - 2 + bobTool, 2);
      }

      // Running arcane casting particles
      if (state === 'RUNNING') {
        const orbit = tick * 0.2;
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(pos.x + Math.cos(orbit) * 18, drawY - 6 + Math.sin(orbit) * 4, 3, 3);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(pos.x - Math.cos(orbit) * 16, drawY - 2 - Math.sin(orbit) * 4, 3, 3);
      }

      // Error lightning flash FX
      if (shock) {
        drawErrorBoltFx(ctx, pos.x, drawY, shock.progress);
      }

      // Status pill above sprite
      const hasStatusBadge = state === 'KILLED' || state === 'RUNNING';
      if (hasStatusBadge) {
        const badgeText = state === 'KILLED' ? '[已退場]' : '[施法中]';
        ctx.font = '10px "Microsoft JhengHei UI", sans-serif';
        const bw = Math.ceil(ctx.measureText(badgeText).width) + 8;
        const bx = Math.round(pos.x - bw / 2);
        const by = drawY - 19;
        ctx.fillStyle = 'rgba(9, 13, 22, 0.86)';
        ctx.fillRect(bx, by, bw, 13);
        ctx.fillStyle = state === 'KILLED' ? '#94a3b8' : '#4ade80';
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, pos.x, by + 10);
      }

      // Chat bubble above sprite / status badge
      if (bubble) {
        const bubbleAnchorY = hasStatusBadge ? drawY - 24 : drawY - 8;
        drawChatBubble(bubble, Math.round(pos.x), bubbleAnchorY);
      }

      // Floating cursor triangle strictly above status pill
      if (isSelected) {
        const arrowOffset = bubble ? 42 : hasStatusBadge ? 28 : 15;
        const arrowY = drawY - arrowOffset + Math.round(Math.sin(tick * 0.18) * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(pos.x - 4, arrowY, 8, 3);
        ctx.fillRect(pos.x - 2, arrowY + 3, 4, 3);
      }

      // Nameplate pill vs compact role-colored dot during roaming
      const showFullNameplate = !usingRoam || isSelected || isHovered || state === 'RUNNING';
      let boxLeft = drawX - 6;
      let boxW = spritePx + 12;
      let boxBottom = Math.round(pos.y + spritePx / 2 + 12);

      if (showFullNameplate) {
        ctx.font = '11px "Microsoft JhengHei UI", sans-serif';
        const rawLabel = formatStageLabel(node.displayName, node.conversationId);
        const label = fitLabel(ctx, rawLabel, maxLabelWidth);
        const pillW = Math.min(maxLabelWidth + 10, Math.max(46, Math.ceil(ctx.measureText(label).width) + 10));
        const pillX = Math.round(pos.x - pillW / 2);
        const pillY = Math.round(pos.y + spritePx / 2 + 6);

        ctx.fillStyle = 'rgba(9, 13, 22, 0.9)';
        ctx.fillRect(pillX, pillY, pillW, 16);
        ctx.strokeStyle = isSelected ? '#fbbf24' : isHovered ? '#38bdf8' : '#334155';
        ctx.lineWidth = 1;
        ctx.strokeRect(pillX + 0.5, pillY + 0.5, pillW - 1, 15);

        ctx.textAlign = 'center';
        ctx.fillStyle = state === 'KILLED' ? '#94a3b8' : '#f1f5f9';
        ctx.fillText(label, pos.x, pillY + 12);

        boxLeft = Math.min(boxLeft, pillX);
        boxW = Math.max(boxW, pillW);
        boxBottom = pillY + 18;
      } else {
        const dotColor = ROLE_DOT_COLORS[roleKind] || PALETTE.O;
        ctx.fillStyle = state === 'KILLED' ? '#64748b' : dotColor;
        ctx.fillRect(Math.round(pos.x - 2), Math.round(pos.y + spritePx / 2 + 4), 4, 4);
      }

      hitBoxes.push({
        id: node.conversationId,
        x: boxLeft,
        y: drawY - 22,
        w: boxW,
        h: boxBottom - (drawY - 22),
      });
    }

    // Flying pixel scrolls on messages
    for (let i = flyingScrolls.length - 1; i >= 0; i--) {
      const fl = flyingScrolls[i];
      const p1 = renderPositions.get(fl.fromId) || positions.get(fl.fromId) || { x: campX, y: campY - 20 };
      const p2 = renderPositions.get(fl.toId) || positions.get(fl.toId) || { x: campX + 60, y: campY - 20 };
      const t = fl.progress;
      const arcY = -Math.sin(t * Math.PI) * 34;
      const sx = Math.round(p1.x + (p2.x - p1.x) * t);
      const sy = Math.round(p1.y + (p2.y - p1.y) * t + arcY);

      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(sx - 6, sy - 4, 12, 8);
      ctx.fillStyle = '#d97706';
      ctx.fillRect(sx - 6, sy - 4, 2, 8);
      ctx.fillRect(sx + 4, sy - 4, 2, 8);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(sx - 1, sy - 1, 2, 2);

      fl.progress += 0.025;
      if (fl.progress >= 1) {
        flyingScrolls.splice(i, 1);
      }
    }

    if (saveBeam) {
      drawSaveBeamFx(ctx, propsLayout.obelisk, saveBeam.progress);
    }

    // Compact full-name / facility / campfire-toast tooltip at top-center of visible viewport
    let tipText = null;
    if (hoveredNode) {
      const stateZh =
        hoveredNode.state === 'RUNNING'
          ? '施法中'
          : hoveredNode.state === 'KILLED'
            ? '已退場'
            : '待命中';
      const fullName = hoveredNode.node.displayName || hoveredNode.node.conversationId.slice(0, 8);
      const toolName = latestToolByNode.get(hoveredNode.node.conversationId);
      const toolHint = toolName ? ` · 🔧 ${classifyToolBadge(toolName).labelZh}` : '';
      tipText = `${fullName} · ${stateZh}${toolHint}`;
    } else if (campfireToast) {
      tipText = campfireToast.text;
    } else if (hoveredPropId) {
      const prop = propHitBoxes.find((p) => p.id === hoveredPropId);
      if (prop) {
        if (prop.id === 'board') {
          tipText = `${prop.tooltip}（共 ${artifactCount} 件）`;
        } else if (prop.id === 'obelisk') {
          tipText = `${prop.tooltip}（已記錄 ${checkpointCount} 次）`;
        } else {
          tipText = prop.tooltip;
        }
      }
    }

    if (tipText) {
      ctx.font = '11px "Microsoft JhengHei UI", sans-serif';
      const wrap = canvas.parentElement;
      const viewCenter =
        wrap && wrap.clientWidth > 0 ? wrap.scrollLeft + Math.floor(wrap.clientWidth / 2) : campX;
      const maxTipW = Math.max(180, (wrap?.clientWidth || w) - 24);
      const clippedTip = fitLabel(ctx, tipText, maxTipW - 16);
      const tipW = Math.ceil(ctx.measureText(clippedTip).width) + 16;
      const tipX = Math.max(8, Math.min(w - tipW - 8, Math.round(viewCenter - tipW / 2)));
      const tipY = 6;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.fillRect(tipX, tipY, tipW, 19);
      ctx.strokeStyle = campfireToast ? '#fbbf24' : '#38bdf8';
      ctx.lineWidth = 1;
      ctx.strokeRect(tipX + 0.5, tipY + 0.5, tipW - 1, 18);
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText(clippedTip, tipX + tipW / 2, tipY + 13);
    }
  }

  function loop() {
    if (collapsed || document.visibilityState === 'hidden') {
      rafId = null;
      return;
    }
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const dt = Math.min(50, Math.max(0, now - lastFrameTs));
    lastFrameTs = now;
    tick++;
    renderFrame(dt);
    rafId = window.requestAnimationFrame(loop);
  }

  function syncLoopState() {
    const shouldRun = !collapsed && document.visibilityState !== 'hidden';
    if (shouldRun && rafId === null) {
      lastFrameTs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      rafId = window.requestAnimationFrame(loop);
    } else if (!shouldRun && rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function hitTestClientEvent(evt) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const px = (evt.clientX - rect.left) * scaleX;
    const py = (evt.clientY - rect.top) * scaleY;
    // Character-first priority
    for (let i = hitBoxes.length - 1; i >= 0; i--) {
      const box = hitBoxes[i];
      if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
        return { kind: 'node', id: box.id };
      }
    }
    for (let i = propHitBoxes.length - 1; i >= 0; i--) {
      const prop = propHitBoxes[i];
      if (px >= prop.x && px <= prop.x + prop.w && py >= prop.y && py <= prop.y + prop.h) {
        return { kind: 'prop', id: prop.id };
      }
    }
    return null;
  }

  function onMouseMove(evt) {
    const hit = hitTestClientEvent(evt);
    const nextNodeId = hit?.kind === 'node' ? hit.id : null;
    const nextPropId = hit?.kind === 'prop' ? hit.id : null;
    if (nextNodeId !== hoveredId || nextPropId !== hoveredPropId) {
      hoveredId = nextNodeId;
      hoveredPropId = nextPropId;
      canvas.style.cursor = hit ? 'pointer' : 'default';
      renderFrame(0);
    }
  }

  function onMouseLeave() {
    if (hoveredId !== null || hoveredPropId !== null) {
      hoveredId = null;
      hoveredPropId = null;
      canvas.style.cursor = 'default';
      renderFrame(0);
    }
  }

  function triggerCampfireStoke() {
    const cx = currentLayout?.campX || Math.floor(canvas.width / 2);
    const cy = currentLayout?.campY || Math.floor(STAGE_HEIGHT * 0.68);
    const colors = ['#fde047', '#fb923c', '#ef4444', '#fef08a'];
    for (let i = 0; i < 18; i++) {
      const angle = -Math.PI * (0.15 + (i / 18) * 0.7);
      const speed = 1.2 + (i % 5) * 0.45;
      stokeSparks.push({
        x: cx + ((i % 7) - 3) * 2,
        y: cy - 6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.6,
        life: 0.9 + (i % 3) * 0.25,
        color: colors[i % colors.length],
      });
    }
    const tierZh =
      cacheTier === 'warm' ? '燃燒溫熱' : cacheTier === 'cooling' ? '餘溫冷卻中' : '已冷卻';
    const hitPct = latestMetrics1c ? `${(Number(latestMetrics1c.cacheHitRatio || 0) * 100).toFixed(1)}%` : '0.0%';
    const remSec = Math.max(0, Math.round(latestMetrics1c?.cacheHeat?.coolingRemainingSeconds || 0));
    campfireToast = {
      text: `🔥 篝火添柴！狀態: ${tierZh} · 命中率: ${hitPct} · 剩餘冷卻: ${remSec}s`,
      remainingMs: 3200,
    };
  }

  function onClick(evt) {
    const hit = hitTestClientEvent(evt);
    if (!hit) return;
    if (hit.kind === 'node') {
      selectedId = hit.id;
      lastAutoScrolledId = hit.id;
      roam.setPinned(lifeModeEnabled ? selectedId : null);
      renderFrame(0);
      if (typeof onSelectNode === 'function') {
        onSelectNode(hit.id);
      }
      return;
    }
    if (hit.kind === 'prop') {
      if (hit.id === 'campfire') {
        triggerCampfireStoke();
      }
      renderFrame(0);
      if (typeof onInteractProp === 'function') {
        onInteractProp(hit.id);
      }
    }
  }

  function onResize() {
    renderFrame(0);
  }

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function' && canvas.parentElement) {
    resizeObserver = new ResizeObserver(() => {
      renderFrame(0);
    });
    resizeObserver.observe(canvas.parentElement);
  } else {
    window.addEventListener('resize', onResize);
  }

  document.addEventListener('visibilitychange', syncLoopState);
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mouseleave', onMouseLeave);
  canvas.addEventListener('click', onClick);

  syncLoopState();

  return {
    setData({
      hierarchy,
      metrics1c,
      selectedNodeId,
      artifactCount: nextArtifactCount,
      checkpointCount: nextCheckpointCount,
      latestToolByNode: nextToolMap,
    } = {}) {
      const prevRootId = rootId;
      rootId = hierarchy?.rootId || null;
      nodes = Array.isArray(hierarchy?.nodes) ? hierarchy.nodes : [];
      latestMetrics1c = metrics1c || null;
      cacheTier = metrics1c?.cacheHeat?.tier || 'cold';
      if (typeof nextArtifactCount === 'number') {
        artifactCount = nextArtifactCount;
      }
      if (typeof nextCheckpointCount === 'number') {
        checkpointCount = nextCheckpointCount;
      }
      if (nextToolMap instanceof Map) {
        latestToolByNode = nextToolMap;
      } else if (nextToolMap && typeof nextToolMap === 'object') {
        latestToolByNode = new Map(Object.entries(nextToolMap));
      }
      if (selectedNodeId) {
        selectedId = selectedNodeId;
      } else if (!selectedId && rootId) {
        selectedId = rootId;
      }
      if (prevRootId !== rootId) {
        initialLoadDone = false;
        animators.clear();
      }
      const layout = refreshLayout();
      syncActorsToLayout(layout, !initialLoadDone);
      initialLoadDone = true;
      renderFrame(0);
      if (selectedId && selectedId !== lastAutoScrolledId) {
        lastAutoScrolledId = selectedId;
        ensureSelectedVisible(currentLayout);
      }
    },
    setSelectedNode(nodeId) {
      selectedId = nodeId;
      lastAutoScrolledId = nodeId;
      roam.setPinned(lifeModeEnabled ? selectedId : null);
      renderFrame(0);
      ensureSelectedVisible(currentLayout);
    },
    setCollapsed(nextCollapsed) {
      collapsed = Boolean(nextCollapsed);
      syncLoopState();
    },
    setLifeMode(on) {
      lifeModeEnabled = Boolean(on);
      roam.setLifeMode(lifeModeEnabled);
      roam.setPinned(lifeModeEnabled ? selectedId : null);
      renderFrame(0);
    },
    isLifeMode() {
      return lifeModeEnabled;
    },
    triggerScrollFlight(fromId, toId) {
      if (flyingScrolls.length > 6) flyingScrolls.shift();
      flyingScrolls.push({ fromId, toId, progress: 0 });
    },
    triggerCheckpointBeam() {
      saveBeam = { progress: 0 };
    },
    triggerErrorShock(nodeId) {
      const targetId = nodeId || selectedId || rootId;
      if (!targetId) return;
      errorShocks.set(targetId, { progress: 0 });
    },
    triggerCampfireStoke,
    destroy() {
      document.removeEventListener('visibilitychange', syncLoopState);
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('click', onClick);
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      } else {
        window.removeEventListener('resize', onResize);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
  };
}

export function renderMiniStepChart(canvas, metrics1c) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#090c12';
  ctx.fillRect(0, 0, w, h);

  const series = Array.isArray(metrics1c?.series) ? metrics1c.series : [];
  const windowMax = Math.max(
    1,
    metrics1c?.contextWindowTokens || 512_000,
    metrics1c?.compactionThreshold || 475_000,
    ...series.map((s) => s.currentContextTokens || 0),
  );

  // Compaction threshold dashed crimson line
  const threshY = Math.round(h - 4 - ((metrics1c?.compactionThreshold || 475_000) / windowMax) * (h - 8));
  ctx.fillStyle = 'rgba(239, 68, 68, 0.75)';
  for (let x = 2; x < w - 2; x += 6) {
    ctx.fillRect(x, threshY, 3, 1);
  }

  if (!series.length) {
    ctx.fillStyle = '#64748b';
    ctx.font = '10px "Microsoft JhengHei UI", sans-serif';
    ctx.fillText('尚無步數樣本', 8, Math.floor(h / 2) + 3);
    return;
  }

  const maxBars = Math.min(series.length, 48);
  const slice = series.slice(series.length - maxBars);
  const barW = Math.max(2, Math.floor((w - 8) / maxBars) - 1);
  const stepX = (w - 8) / maxBars;

  for (let i = 0; i < slice.length; i++) {
    const pt = slice[i];
    const x = Math.round(4 + i * stepX);
    if (pt.isCheckpoint) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(x, 4, Math.max(2, barW), h - 8);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(x, 2, Math.max(3, barW), 3);
      continue;
    }
    const barH = Math.max(2, Math.round((pt.currentContextTokens / windowMax) * (h - 8)));
    const y = h - 4 - barH;
    ctx.fillStyle = pt.cacheReadTokens > pt.uncachedInputTokens ? '#f2b738' : '#3b82f6';
    ctx.fillRect(x, y, barW, barH);
  }
}
