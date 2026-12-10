// Pure ES module for 280px 4-layer 16-bit Pixel Adventure Camp scenery,
// sky themes, 8x8 tool badges, interactive facility layout, and FX renderers.
// Zero DOM/window/canvas dependencies so Node tests can import directly.

export const STAGE_HEIGHT = 280;

const ICON_PALETTE = {
  Y: '#fbbf24',
  W: '#f8fafc',
  B: '#3b82f6',
  G: '#22c55e',
  R: '#ef4444',
  C: '#38bdf8',
  O: '#f97316',
  P: '#a78bfa',
  K: '#0f172a',
  D: '#334155',
  S: '#e2c4a0',
};

const TOOL_GRIDS = {
  scroll: [
    '.YYYYYY.',
    'YSSSSSSY',
    'YSSKKSSY',
    'YSSSSSSY',
    'YSSKKKSY',
    'YSSSSSSY',
    '.YYYYYY.',
    '........',
  ],
  anvil: [
    '...CC...',
    '..CC....',
    '...CC...',
    'DDDDDDDD',
    '.DDDDDD.',
    '..DDDD..',
    '.DDDDDD.',
    '........',
  ],
  hammer: [
    '..OOOOW.',
    '.OOOOOW.',
    '..KOOOK.',
    '...KK...',
    '...KK...',
    '...KK...',
    '...KK...',
    '........',
  ],
  lens: [
    '..PPPP..',
    '.PCCCCP.',
    'PCCWWCCP',
    'PCCCCCCP',
    '.PCCCCP.',
    '..PPPPK.',
    '.....KK.',
    '......K.',
  ],
  horn: [
    '......GG',
    '....GGGG',
    '..GGGGGG',
    'GGGGYYGG',
    '.GGGGGGG',
    '...GGGG.',
    '....YY..',
    '........',
  ],
  gear: [
    '..D..D..',
    '.DDDDDD.',
    'DDWWWWDD',
    '.DWKKWD.',
    'DDWWWWDD',
    '.DDDDDD.',
    '..D..D..',
    '........',
  ],
};

export function getSkyTheme(hour, { compactionRatio = 0, overflow = false } = {}) {
  const h = (((Number(hour) || 0) % 24) + 24) % 24;

  let period = 'night';
  let labelZh = '星空夜';
  let top = '#060913';
  let mid = '#0c1528';
  let horizon = '#172542';
  let celestial = 'moon';
  let starAlpha = 0.9;
  let fireflies = true;
  let clouds = false;

  if (h >= 5 && h < 7) {
    period = 'dawn';
    labelZh = '晨曦';
    top = '#1e1b4b';
    mid = '#7c2d12';
    horizon = '#f59e0b';
    celestial = 'sun';
    starAlpha = 0.25;
    fireflies = false;
    clouds = true;
  } else if (h >= 7 && h < 16) {
    period = 'day';
    labelZh = '晴晝';
    top = '#0f294a';
    mid = '#1d4e89';
    horizon = '#38bdf8';
    celestial = 'sun';
    starAlpha = 0;
    fireflies = false;
    clouds = true;
  } else if (h >= 16 && h < 19) {
    period = 'dusk';
    labelZh = '黃昏';
    top = '#17153b';
    mid = '#6b2158';
    horizon = '#ea580c';
    celestial = 'sun';
    starAlpha = 0.45;
    fireflies = true;
    clouds = true;
  }

  let alertLevel = 'normal';
  let alertTint = null;
  if (overflow) {
    alertLevel = 'overload';
    alertTint = 'rgba(168, 85, 247, 0.28)';
  } else if (Number(compactionRatio) >= 0.85) {
    alertLevel = 'warn';
    alertTint = 'rgba(239, 68, 68, 0.22)';
  }

  return {
    period,
    labelZh,
    top,
    mid,
    horizon,
    celestial,
    starAlpha,
    fireflies,
    clouds,
    alertLevel,
    alertTint,
  };
}

export function classifyToolBadge(toolName) {
  const raw = String(toolName || '').trim().toLowerCase();
  if (/read_file|view_|cat|open/.test(raw)) {
    return { kind: 'scroll', labelZh: '讀檔捲軸', accent: '#fde047', grid: TOOL_GRIDS.scroll };
  }
  if (/run_command|exec|terminal|shell|bash/.test(raw)) {
    return { kind: 'anvil', labelZh: '終端雷砧', accent: '#38bdf8', grid: TOOL_GRIDS.anvil };
  }
  if (/edit_file|write_file|replace|patch|create/.test(raw)) {
    return { kind: 'hammer', labelZh: '鍛造寫檔', accent: '#f97316', grid: TOOL_GRIDS.hammer };
  }
  if (/grep|search|find|list|query|trace/.test(raw)) {
    return { kind: 'lens', labelZh: '魔導搜尋', accent: '#a78bfa', grid: TOOL_GRIDS.lens };
  }
  if (/subagent|message|swarm|delegate/.test(raw)) {
    return { kind: 'horn', labelZh: '號角派令', accent: '#4ade80', grid: TOOL_GRIDS.horn };
  }
  return { kind: 'gear', labelZh: '工具施法', accent: '#94a3b8', grid: TOOL_GRIDS.gear };
}

export function computeCampPropsLayout(
  stageWidth,
  stageHeight = STAGE_HEIGHT,
  campX = Math.floor(stageWidth / 2),
  campY = Math.floor(stageHeight * 0.68),
) {
  const w = Math.max(480, Math.floor(Number(stageWidth) || 960));
  const h = Math.max(200, Math.floor(Number(stageHeight) || STAGE_HEIGHT));
  const horizonY = Math.floor(h * 0.56);

  const tentCx = Math.max(58, campX - 188);
  const tentBaseY = horizonY + 8;
  const tent = {
    id: 'tent',
    x: tentCx - 34,
    y: tentBaseY - 48,
    w: 68,
    h: 52,
    cx: tentCx,
    baseY: tentBaseY,
    tooltip: '⛺ 指揮官主帳篷 · 點擊切回主指揮官',
  };

  const boardMinCx = Math.max(122, tent.x + tent.w + 8 + 22);
  const boardCx = Math.max(boardMinCx, campX - 88);
  const boardBaseY = horizonY + 6;
  const board = {
    id: 'board',
    x: boardCx - 22,
    y: boardBaseY - 38,
    w: 44,
    h: 42,
    cx: boardCx,
    baseY: boardBaseY,
    tooltip: '📋 任務告示牌 · 點擊開啟產物寶箱 (Artifacts)',
  };

  const campfire = {
    id: 'campfire',
    x: campX - 28,
    y: campY - 26,
    w: 56,
    h: 44,
    cx: campX,
    baseY: campY,
    tooltip: '🔥 石磚篝火 · 點擊添柴噴火花並查看快取狀態',
  };

  const obeliskMinCx = campfire.x + campfire.w + 8 + 18;
  const obeliskCx = Math.max(obeliskMinCx, Math.min(w - 52, campX + 94));
  const obeliskBaseY = horizonY + 8;
  const obelisk = {
    id: 'obelisk',
    x: obeliskCx - 18,
    y: obeliskBaseY - 50,
    w: 36,
    h: 54,
    cx: obeliskCx,
    baseY: obeliskBaseY,
    tooltip: '🗿 營地存檔石碑 · 點擊跳轉最近 CHECKPOINT',
  };

  return {
    horizonY,
    tent,
    board,
    obelisk,
    campfire,
    props: [tent, board, obelisk, campfire],
  };
}

export function drawSkyLayer(ctx, w, h, horizonY, theme, tick) {
  // Banded 16-bit sky stripes (6 horizontal bands for authentic retro pixel sky)
  const bands = 6;
  const bandH = Math.ceil(horizonY / bands);
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = i < 2 ? theme.top : i < 4 ? theme.mid : theme.horizon;
    ctx.fillRect(0, i * bandH, w, bandH + 1);
  }
  // Smooth blend strips between top/mid and mid/horizon
  ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
  ctx.fillRect(0, bandH * 2 - 4, w, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(0, bandH * 4 - 4, w, 4);

  if (theme.alertTint) {
    ctx.fillStyle = theme.alertTint;
    ctx.fillRect(0, 0, w, horizonY);
  }

  // Twinkling pixel stars
  if (theme.starAlpha > 0) {
    for (let sx = 18; sx < w; sx += 44) {
      const sy = 10 + ((sx * 13) % Math.max(24, horizonY - 46));
      const twinkle = (Math.floor(tick / 18) + sx) % 5 === 0 ? 0.35 : 1;
      ctx.fillStyle = `rgba(241, 245, 249, ${(theme.starAlpha * twinkle).toFixed(2)})`;
      const sz = sx % 88 === 18 ? 3 : 2;
      ctx.fillRect(sx, sy, sz, sz);
    }
  }

  // Pixel sun or crescent moon
  const celestialX = Math.min(w - 72, Math.max(64, Math.floor(w * 0.82)));
  const celestialY = 28;
  if (theme.celestial === 'moon') {
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(celestialX - 8, celestialY - 8, 16, 16);
    ctx.fillRect(celestialX - 10, celestialY - 4, 20, 8);
    ctx.fillStyle = theme.top;
    ctx.fillRect(celestialX - 2, celestialY - 8, 12, 12);
  } else {
    ctx.fillStyle = 'rgba(253, 224, 71, 0.25)';
    ctx.fillRect(celestialX - 14, celestialY - 14, 28, 28);
    ctx.fillStyle = theme.period === 'day' ? '#fde047' : '#fb923c';
    ctx.fillRect(celestialX - 9, celestialY - 9, 18, 18);
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(celestialX - 5, celestialY - 5, 10, 10);
  }

  // Drifting pixel clouds
  if (theme.clouds) {
    const cloudColor = theme.period === 'day' ? 'rgba(248, 250, 252, 0.72)' : 'rgba(251, 191, 36, 0.36)';
    ctx.fillStyle = cloudColor;
    for (let c = 0; c < 3; c++) {
      const cx = Math.floor(((tick * (0.18 + c * 0.05) + c * 290) % (w + 120)) - 60);
      const cy = 22 + c * 22;
      ctx.fillRect(cx, cy, 34, 8);
      ctx.fillRect(cx + 6, cy - 6, 20, 6);
      ctx.fillRect(cx + 12, cy - 9, 10, 3);
    }
  }

  // Night/dusk fireflies
  if (theme.fireflies) {
    for (let f = 0; f < 10; f++) {
      const fx = Math.floor(((f * 137 + Math.sin(tick * 0.03 + f) * 26) % Math.max(120, w - 40)) + 20);
      const fy = Math.floor(horizonY - 12 + Math.cos(tick * 0.04 + f * 1.7) * 24);
      const pulse = Math.sin(tick * 0.1 + f * 2.1);
      if (pulse > -0.2) {
        ctx.fillStyle = f % 2 === 0 ? '#bef264' : '#fde047';
        ctx.fillRect(fx, fy, 3, 3);
      }
    }
  }
}

function drawPineTree(ctx, cx, baseY, scale, isNight) {
  const trunkW = Math.round(6 * scale);
  const trunkH = Math.round(10 * scale);
  ctx.fillStyle = '#452815';
  ctx.fillRect(cx - Math.floor(trunkW / 2), baseY - trunkH, trunkW, trunkH);

  const leafDark = isNight ? '#113026' : '#14532d';
  const leafMid = isNight ? '#1a4737' : '#166534';
  const leafTip = isNight ? '#245e49' : '#22c55e';

  const tiers = [
    { w: 28, h: 12, yOff: 10 },
    { w: 22, h: 11, yOff: 20 },
    { w: 14, h: 10, yOff: 29 },
  ];
  for (const t of tiers) {
    const tw = Math.round(t.w * scale);
    const th = Math.round(t.h * scale);
    const ty = baseY - Math.round(t.yOff * scale) - th;
    ctx.fillStyle = leafDark;
    ctx.fillRect(cx - Math.floor(tw / 2), ty, tw, th);
    ctx.fillStyle = leafMid;
    ctx.fillRect(cx - Math.floor(tw / 2) + 2, ty + 2, Math.max(2, tw - 4), Math.max(2, th - 4));
    ctx.fillStyle = leafTip;
    ctx.fillRect(cx - Math.floor(tw / 4), ty, Math.max(2, Math.floor(tw / 2)), 3);
  }
}

export function drawMountainsAndForest(ctx, w, h, horizonY, theme, tick, activeCount = 0) {
  const isNight = theme.period === 'night';
  // Distant pixel mountain ridge
  const ridgeColor = isNight ? '#0f1b33' : theme.period === 'day' ? '#1e3a5f' : '#2c1d3b';
  const peakHighlight = isNight ? '#1b2e52' : theme.period === 'day' ? '#2c5282' : '#4a2545';

  ctx.fillStyle = ridgeColor;
  for (let mx = 0; mx < w; mx += 160) {
    ctx.fillRect(mx, horizonY - 26, 92, 26);
    ctx.fillRect(mx + 16, horizonY - 40, 60, 14);
    ctx.fillRect(mx + 32, horizonY - 50, 28, 10);
    ctx.fillStyle = peakHighlight;
    ctx.fillRect(mx + 34, horizonY - 50, 10, 8);
    ctx.fillStyle = ridgeColor;
    ctx.fillRect(mx + 76, horizonY - 20, 84, 20);
    ctx.fillRect(mx + 96, horizonY - 32, 46, 12);
  }

  // Ground clearing + grass edge
  ctx.fillStyle = isNight ? '#0f1722' : '#14261c';
  ctx.fillRect(0, horizonY, w, h - horizonY);
  ctx.fillStyle = isNight ? '#1b2c38' : '#1f3d2b';
  ctx.fillRect(0, horizonY, w, 4);

  // Grass tufts & camp pebbles across clearing
  for (let gx = 20; gx < w - 16; gx += 46) {
    const gy = horizonY + 28 + ((gx * 17) % Math.max(24, h - horizonY - 42));
    ctx.fillStyle = isNight ? '#1e3338' : '#265336';
    ctx.fillRect(gx, gy, 4, 2);
    ctx.fillRect(gx + 2, gy - 2, 2, 2);
    if (gx % 92 === 20) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(gx + 18, gy + 8, 3, 2);
    }
  }

  // Flank pine trees (kept clear of center camp props)
  const campCenter = Math.floor(w / 2);
  for (let tx = 24; tx < w - 20; tx += 48) {
    if (Math.abs(tx - campCenter) < 235) continue;
    const scale = tx % 96 === 24 ? 1.15 : 0.9;
    drawPineTree(ctx, tx, horizonY + 4, scale, isNight);
  }

  // Wooden camp fence posts along outer flanks
  ctx.fillStyle = '#5c3a21';
  for (let fx = 16; fx < w - 16; fx += 32) {
    if (Math.abs(fx - campCenter) < 228) continue;
    ctx.fillRect(fx, horizonY - 12, 4, 14);
    ctx.fillRect(fx, horizonY - 8, 28, 3);
  }

  // Camp banner flagpole near right flank of clearing
  const poleX = Math.min(w - 28, campCenter + 162);
  const poleBaseY = horizonY + 6;
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(poleX, poleBaseY - 46, 3, 46);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(poleX - 1, poleBaseY - 49, 5, 4);

  const flutterSpeed = activeCount > 0 ? 0.25 : 0.09;
  const wave1 = Math.round(Math.sin(tick * flutterSpeed) * 2);
  const wave2 = Math.round(Math.cos(tick * flutterSpeed) * 2);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(poleX + 3, poleBaseY - 45, 10, 12);
  ctx.fillRect(poleX + 13, poleBaseY - 45 + wave1, 10, 10);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(poleX + 6, poleBaseY - 41, 4, 4);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(poleX + 23, poleBaseY - 44 + wave2, 5, 7);
}

export function drawCampProps(
  ctx,
  layout,
  { artifactCount = 0, checkpointCount = 0, hoveredPropId = null, tick = 0 } = {},
) {
  const { tent, board, obelisk } = layout;

  // 1. Commander Pavilion Tent + Crates
  {
    const { cx, baseY } = tent;
    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(cx - 32, baseY - 2, 64, 5);
    // Tent body
    ctx.fillStyle = '#1e40af';
    ctx.fillRect(cx - 28, baseY - 26, 56, 26);
    ctx.fillRect(cx - 22, baseY - 34, 44, 8);
    ctx.fillRect(cx - 12, baseY - 40, 24, 6);
    // Gold trim & roof ridge
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(cx - 28, baseY - 26, 56, 3);
    ctx.fillRect(cx - 3, baseY - 44, 6, 4);
    // Tent opening + warm interior lantern glow
    ctx.fillStyle = '#090d16';
    ctx.fillRect(cx - 8, baseY - 20, 16, 20);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.fillRect(cx - 5, baseY - 14, 10, 14);
    // Tent roof pennant
    const flagSwing = Math.floor(tick / 12) % 2;
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(cx + 1, baseY - 48 + flagSwing, 9, 4);
    // Wooden supply crate beside tent
    ctx.fillStyle = '#78350f';
    ctx.fillRect(cx - 36, baseY - 12, 12, 12);
    ctx.fillStyle = '#b45309';
    ctx.fillRect(cx - 34, baseY - 10, 8, 8);

    if (hoveredPropId === 'tent') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tent.x, tent.y, tent.w, tent.h);
    }
  }

  // 2. Quest / Artifacts Notice Board
  {
    const { cx, baseY } = board;
    ctx.fillStyle = '#5c3a21';
    ctx.fillRect(cx - 16, baseY - 28, 4, 28);
    ctx.fillRect(cx + 12, baseY - 28, 4, 28);
    // Board backing
    ctx.fillStyle = '#7c4d2b';
    ctx.fillRect(cx - 20, baseY - 34, 40, 22);
    ctx.fillStyle = '#b45309';
    ctx.fillRect(cx - 18, baseY - 32, 36, 18);
    // Roof cap
    ctx.fillStyle = '#452815';
    ctx.fillRect(cx - 22, baseY - 37, 44, 4);

    // Dynamic pinned artifact scroll notes (up to 6)
    const notesCount = Math.min(Math.max(0, Number(artifactCount) || 0), 6);
    const noteColors = ['#fef3c7', '#bae6fd', '#bbf7d0', '#fde68a', '#fbcfe8', '#ddd6fe'];
    for (let i = 0; i < notesCount; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const nx = cx - 15 + col * 11;
      const ny = baseY - 30 + row * 8;
      ctx.fillStyle = noteColors[i % noteColors.length];
      ctx.fillRect(nx, ny, 8, 6);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(nx + 3, ny, 2, 2);
    }

    if (hoveredPropId === 'board') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(board.x, board.y, board.w, board.h);
    }
  }

  // 3. Checkpoint Save Obelisk
  {
    const { cx, baseY } = obelisk;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(cx - 16, baseY - 2, 32, 5);
    // Pedestal
    ctx.fillStyle = '#334155';
    ctx.fillRect(cx - 14, baseY - 10, 28, 10);
    // Pillar
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx - 10, baseY - 38, 20, 28);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(cx - 7, baseY - 46, 14, 8);
    ctx.fillRect(cx - 4, baseY - 50, 8, 4);

    // Glowing rune notches for each CHECKPOINT (up to 6)
    const runes = Math.min(Math.max(0, Number(checkpointCount) || 0), 6);
    const pulse = 0.7 + 0.3 * Math.sin(tick * 0.14);
    for (let r = 0; r < runes; r++) {
      const rx = cx - 5 + (r % 2) * 8;
      const ry = baseY - 16 - Math.floor(r / 2) * 8;
      ctx.fillStyle = `rgba(251, 191, 36, ${pulse.toFixed(2)})`;
      ctx.fillRect(rx, ry, 3, 4);
    }
    if (runes === 0) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(cx - 2, baseY - 28, 4, 10);
    }

    if (hoveredPropId === 'obelisk') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(obelisk.x, obelisk.y, obelisk.w, obelisk.h);
    }
  }
}

export function drawStoneCampfire(ctx, cx, cy, tier, tick, { overflow = false, hovered = false } = {}) {
  // Stone ring
  const stones = [
    [-22, 6, 8, 6],
    [-14, 11, 9, 5],
    [-3, 12, 8, 5],
    [7, 11, 9, 5],
    [15, 6, 8, 6],
    [-18, 1, 6, 5],
    [13, 1, 6, 5],
  ];
  for (const [ox, oy, sw, sh] of stones) {
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx + ox, cy + oy, sw, sh);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(cx + ox + 1, cy + oy, Math.max(2, sw - 2), 2);
  }

  // Logs
  ctx.fillStyle = '#5c3a21';
  ctx.fillRect(cx - 16, cy + 5, 32, 6);
  ctx.fillStyle = '#7c4d2b';
  ctx.fillRect(cx - 12, cy + 2, 24, 5);

  if (tier === 'cold') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(cx - 9, cy - 1, 18, 4);
    const smokeY = cy - 8 - (tick % 14);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.fillRect(cx - 2 + Math.sin(tick * 0.15) * 3, smokeY, 4, 4);
  } else if (tier === 'cooling') {
    const pulse = 0.55 + 0.35 * Math.sin(tick * 0.18);
    ctx.fillStyle = `rgba(249, 115, 22, ${pulse.toFixed(2)})`;
    ctx.fillRect(cx - 10, cy - 2, 20, 6);
    ctx.fillStyle = overflow ? '#e879f9' : '#fbbf24';
    ctx.fillRect(cx - 5, cy - 1, 10, 3);
    if (tick % 16 < 8) {
      ctx.fillStyle = overflow ? '#c084fc' : '#fb923c';
      ctx.fillRect(cx - 2, cy - 10 - (tick % 6), 3, 3);
    }
  } else {
    // Warm or Arcane Overload flame
    const glowColor = overflow ? 'rgba(168, 85, 247, 0.42)' : 'rgba(251, 191, 36, 0.35)';
    const grad = ctx.createRadialGradient(cx, cy - 6, 4, cx, cy - 6, 52);
    grad.addColorStop(0, glowColor);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 52, cy - 56, 104, 78);

    const flicker = Math.floor(tick / 6) % 3;
    ctx.fillStyle = overflow ? '#9333ea' : '#ef4444';
    ctx.fillRect(cx - 12, cy - 8, 24, 12);
    ctx.fillRect(cx - 8, cy - 16 - flicker * 2, 16, 10);

    ctx.fillStyle = overflow ? '#e879f9' : '#f97316';
    ctx.fillRect(cx - 9, cy - 6, 18, 10);
    ctx.fillRect(cx - 5, cy - 14 - (2 - flicker) * 2, 10, 10);

    ctx.fillStyle = '#fde047';
    ctx.fillRect(cx - 5, cy - 4, 10, 7);
    ctx.fillRect(cx - 2, cy - 10 - flicker, 5, 6);

    ctx.fillStyle = overflow ? '#f0abfc' : '#fef08a';
    const sy1 = cy - 20 - ((tick * 1.2) % 24);
    const sy2 = cy - 16 - (((tick + 11) * 1.1) % 22);
    ctx.fillRect(cx - 6 + Math.sin(tick * 0.2) * 4, sy1, 2, 2);
    ctx.fillRect(cx + 5 + Math.cos(tick * 0.17) * 4, sy2, 2, 2);
  }

  if (hovered) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - 28, cy - 26, 56, 44);
  }
}

export function drawToolIcon8(ctx, badge, x, y, pixelSize = 2) {
  if (!badge || !Array.isArray(badge.grid)) return;
  const size = 8 * pixelSize;
  ctx.fillStyle = 'rgba(9, 13, 22, 0.9)';
  ctx.fillRect(x - 2, y - 2, size + 4, size + 4);
  ctx.strokeStyle = badge.accent || '#94a3b8';
  ctx.lineWidth = 1;
  ctx.strokeRect(x - 1.5, y - 1.5, size + 3, size + 3);

  for (let row = 0; row < badge.grid.length; row++) {
    const line = badge.grid[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      ctx.fillStyle = ICON_PALETTE[ch] || '#f8fafc';
      ctx.fillRect(x + col * pixelSize, y + row * pixelSize, pixelSize, pixelSize);
    }
  }
}

export function drawSaveBeamFx(ctx, obelisk, progress) {
  if (!obelisk || progress < 0 || progress >= 1) return;
  const alpha = Math.sin(progress * Math.PI);
  const beamW = Math.round(14 + Math.sin(progress * Math.PI) * 8);
  const cx = obelisk.cx;
  const topY = 8;
  const botY = obelisk.baseY - 10;

  ctx.fillStyle = `rgba(251, 191, 36, ${(alpha * 0.42).toFixed(2)})`;
  ctx.fillRect(cx - Math.floor(beamW / 2), topY, beamW, botY - topY);
  ctx.fillStyle = `rgba(254, 249, 195, ${(alpha * 0.68).toFixed(2)})`;
  ctx.fillRect(cx - 3, topY, 6, botY - topY);

  // Rising pixel sparkles
  for (let i = 0; i < 6; i++) {
    const sy = Math.round(botY - ((progress * 1.4 + i * 0.14) % 1) * (botY - topY));
    const sx = cx + ((i % 2 === 0 ? -1 : 1) * (4 + (i * 3) % 10));
    ctx.fillStyle = `rgba(254, 240, 138, ${alpha.toFixed(2)})`;
    ctx.fillRect(sx, sy, 3, 3);
  }

  // Floating pixel banner
  const textY = Math.round(obelisk.y - 10 - progress * 16);
  ctx.font = 'bold 11px "Microsoft JhengHei UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = `rgba(15, 23, 42, ${(alpha * 0.9).toFixed(2)})`;
  ctx.fillRect(cx - 52, textY - 12, 104, 16);
  ctx.fillStyle = `rgba(253, 224, 71, ${alpha.toFixed(2)})`;
  ctx.fillText('SAVE! 記憶壓縮', cx, textY);
}

export function drawErrorBoltFx(ctx, cx, topY, progress) {
  if (progress < 0 || progress >= 1) return;
  const flash = Math.floor(progress * 10) % 2 === 0;
  const boltX = Math.round(cx - 5);
  const boltY = Math.round(topY - 24);

  ctx.fillStyle = flash ? '#ef4444' : '#fde047';
  ctx.fillRect(boltX + 4, boltY, 6, 4);
  ctx.fillRect(boltX + 2, boltY + 4, 6, 4);
  ctx.fillRect(boltX, boltY + 8, 8, 4);
  ctx.fillRect(boltX + 4, boltY + 12, 5, 4);
  ctx.fillRect(boltX + 2, boltY + 16, 4, 4);

  ctx.font = 'bold 12px "Microsoft JhengHei UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ef4444';
  ctx.fillText('!', boltX + 12, boltY + 14);
}

export function drawSparkBurst(ctx, sparks) {
  if (!Array.isArray(sparks) || !sparks.length) return;
  for (const sp of sparks) {
    ctx.fillStyle = sp.color || '#fde047';
    const sz = sp.life > 0.4 ? 3 : 2;
    ctx.fillRect(Math.round(sp.x), Math.round(sp.y), sz, sz);
  }
}
