// Pure ES module for 16x16 sprite action frames, actor animators, and camp roaming simulation.
// Zero DOM/window/canvas dependencies so Node unit tests can import directly.

export const ACTIONS = Object.freeze(['idle', 'walk', 'cast', 'sit', 'retire']);
export const FRAMES_PER_ACTION = 4;

const FRAME_DURATION_MS = 140;
const WALK_SPEED_PX_MS = 0.09;
const ROAM_SPEED_PX_MS = 0.05;
const EMPTY_ROW = '................';
const CHAT_BUBBLES = ['…', '!', '♪'];

function cloneGrid(grid) {
  return grid.map((row) => String(row));
}

function replaceRow(grid, rowIdx, newRow) {
  const next = cloneGrid(grid);
  if (rowIdx >= 0 && rowIdx < next.length) {
    next[rowIdx] = String(newRow).padEnd(16, '.').slice(0, 16);
  }
  return next;
}

function shiftRow(grid, rowIdx, dx) {
  const next = cloneGrid(grid);
  if (rowIdx < 0 || rowIdx >= next.length || !dx) return next;
  const src = next[rowIdx];
  let out = '';
  for (let c = 0; c < 16; c++) {
    const srcCol = c - dx;
    out += srcCol >= 0 && srcCol < 16 ? src[srcCol] : '.';
  }
  next[rowIdx] = out;
  return next;
}

function shiftGridDown(grid, rows) {
  const out = [];
  for (let r = 0; r < 16; r++) {
    const srcIdx = r - rows;
    out.push(srcIdx >= 0 && srcIdx < 16 ? String(grid[srcIdx]) : EMPTY_ROW);
  }
  return out;
}

function findNonEmptyRows(grid) {
  const indices = [];
  for (let r = 0; r < grid.length; r++) {
    if (/[^.]/.test(grid[r])) {
      indices.push(r);
    }
  }
  return indices;
}

function setCell(grid, rowIdx, colIdx, ch) {
  if (rowIdx < 0 || rowIdx >= grid.length || colIdx < 0 || colIdx >= 16) return grid;
  const row = grid[rowIdx];
  if (row[colIdx] !== '.') return grid;
  const nextRow = row.slice(0, colIdx) + ch + row.slice(colIdx + 1);
  return replaceRow(grid, rowIdx, nextRow);
}

export function buildActionFrames(baseGrid) {
  const base = cloneGrid(baseGrid);
  const nonEmpty = findNonEmptyRows(base);
  const legRows = nonEmpty.slice(-3);

  // idle: gentle breathing dip on frame 2
  const idle = [cloneGrid(base), cloneGrid(base), shiftGridDown(base, 1), cloneGrid(base)];

  // walk: alternate leg row horizontal strides
  let walkF1 = cloneGrid(base);
  let walkF3 = cloneGrid(base);
  for (let k = 0; k < legRows.length; k++) {
    const rowIdx = legRows[k];
    const sign = k % 2 === 0 ? -1 : 1;
    walkF1 = shiftRow(walkF1, rowIdx, sign);
    walkF3 = shiftRow(walkF3, rowIdx, -sign);
  }
  const walk = [cloneGrid(base), walkF1, cloneGrid(base), walkF3];

  // cast: raise arm rows (7..9) up by 1 row and add arcane sparkles on frame 2
  let castF1 = cloneGrid(base);
  castF1[6] = base[7];
  castF1[7] = base[8];
  castF1[8] = base[9];
  castF1[9] = base[10];
  let castF2 = cloneGrid(castF1);
  castF2 = setCell(castF2, 2, 1, 'C');
  castF2 = setCell(castF2, 2, 14, 'C');
  const cast = [cloneGrid(base), castF1, castF2, cloneGrid(castF1)];

  // sit: lower body progressively while keeping boots planted on the ground
  const sitF1 = shiftGridDown(base, 1);
  const sitF2 = shiftGridDown(base, 2);
  let sitF3 = shiftGridDown(base, 3);
  if (nonEmpty.length > 0) {
    const baseFootRow = base[nonEmpty[nonEmpty.length - 1]];
    const shiftedNonEmpty = findNonEmptyRows(sitF3);
    const bottomIdx = shiftedNonEmpty.length > 0 ? shiftedNonEmpty[shiftedNonEmpty.length - 1] : 15;
    sitF3 = replaceRow(sitF3, bottomIdx, baseFootRow);
  }
  const sit = [cloneGrid(base), sitF1, sitF2, sitF3];

  // retire: grid holds base while alpha fades via animator
  const retire = [cloneGrid(base), cloneGrid(base), cloneGrid(base), cloneGrid(base)];

  return { idle, walk, cast, sit, retire };
}

function deriveActionForState(state, prevState) {
  if (state === 'RUNNING') return 'cast';
  if (state === 'KILLED') return 'retire';
  if (state === 'IDLE' && prevState === 'RUNNING') return 'sit';
  return 'idle';
}

export function createActorAnimator({
  id,
  initialState = 'IDLE',
  spawnFromX = null,
  slotX = 0,
  slotY = 0,
} = {}) {
  let x = spawnFromX !== null ? spawnFromX : slotX;
  let y = slotY;
  let targetX = slotX;
  let targetY = slotY;
  let currentState = initialState;
  let prevState = initialState;
  let walking = spawnFromX !== null && Math.abs(targetX - x) > 1;
  let action = walking ? 'walk' : deriveActionForState(initialState, initialState);
  let frame = 0;
  let elapsedMs = 0;
  let facing = walking ? (targetX >= x ? 1 : -1) : 1;
  let retireDone = false;
  let forcedAction = null;
  let onArriveCb = null;

  function switchAction(nextAction) {
    if (action === nextAction) return;
    action = nextAction;
    frame = 0;
    elapsedMs = 0;
    if (nextAction !== 'retire') {
      retireDone = false;
    }
  }

  function advanceTimer(dt) {
    elapsedMs += dt;
    while (elapsedMs >= FRAME_DURATION_MS) {
      elapsedMs -= FRAME_DURATION_MS;
      if (action === 'sit') {
        if (frame < FRAMES_PER_ACTION - 1) {
          frame++;
        }
      } else if (action === 'retire') {
        if (frame < FRAMES_PER_ACTION - 1) {
          frame++;
        } else {
          retireDone = true;
        }
      } else {
        frame = (frame + 1) % FRAMES_PER_ACTION;
      }
    }
  }

  function computeAlpha() {
    if (forcedAction === null && currentState === 'KILLED' && retireDone) {
      return 0.45;
    }
    if (action === 'retire') {
      return retireDone ? 0.45 : Number((1 - 0.1375 * frame).toFixed(4));
    }
    return 1;
  }

  return {
    update(dtMs, { state, slotX: nextSlotX, slotY: nextSlotY } = {}) {
      const dt = Math.max(0, Number(dtMs) || 0);

      if (nextSlotX !== undefined && nextSlotX !== null) {
        const destY = nextSlotY !== undefined && nextSlotY !== null ? nextSlotY : targetY;
        if (!walking && forcedAction === null && Math.abs(nextSlotX - x) > 2) {
          walking = true;
          switchAction('walk');
        }
        targetX = nextSlotX;
        targetY = destY;
      }

      if (state !== undefined && state !== currentState) {
        prevState = currentState;
        currentState = state;
        retireDone = false;
        if (!walking && forcedAction === null) {
          switchAction(deriveActionForState(currentState, prevState));
        }
      }

      if (walking && forcedAction === null) {
        const dx = targetX - x;
        const dy = targetY - y;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dx) > 0.1) {
          facing = dx >= 0 ? 1 : -1;
        }
        const moveStep = WALK_SPEED_PX_MS * dt;
        if (dist <= 1 || moveStep >= dist) {
          x = targetX;
          y = targetY;
          walking = false;
          const cb = onArriveCb;
          onArriveCb = null;
          if (typeof cb === 'function') cb();
          switchAction(deriveActionForState(currentState, prevState));
        } else {
          x += (dx / dist) * moveStep;
          y += (dy / dist) * moveStep;
          switchAction('walk');
        }
      }

      advanceTimer(dt);
    },

    setPosition(nx, ny, nextFacing) {
      if (typeof nextFacing === 'number' && nextFacing !== 0) {
        facing = nextFacing >= 0 ? 1 : -1;
      } else if (nx !== x && Math.abs(nx - x) > 0.05) {
        facing = nx >= x ? 1 : -1;
      }
      x = nx;
      y = ny;
      walking = false;
    },

    walkTo(nx, ny, onArrive) {
      targetX = nx;
      targetY = ny;
      walking = true;
      forcedAction = null;
      onArriveCb = onArrive || null;
      switchAction('walk');
    },

    forceAction(nextAction) {
      forcedAction = nextAction ?? null;
      if (forcedAction !== null) {
        switchAction(forcedAction);
      } else if (!walking) {
        switchAction(deriveActionForState(currentState, prevState));
      }
    },

    get snapshot() {
      return {
        id,
        action,
        frame,
        x,
        y,
        alpha: computeAlpha(),
        facing,
      };
    },
  };
}

function createMulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRoamingSim({
  seed = 1,
  width = 960,
  height = 188,
  minSeparation = 34,
  margin = 40,
  groundTop = 94,
  groundBottom = 135,
} = {}) {
  const rand = createMulberry32(seed);
  const actors = new Map();
  let boundsW = Math.max(120, Number(width) || 960);
  let boundsH = Math.max(80, Number(height) || 188);
  let gTop = groundTop;
  let gBottom = Math.max(gTop + 4, groundBottom);
  let lifeMode = true;
  let pinnedId = null;
  let clockMs = 0;

  function randRange(min, max) {
    return min + rand() * (max - min);
  }

  function getBounds() {
    const minX = Math.min(margin, boundsW / 2);
    const maxX = Math.max(minX + 1, boundsW - margin);
    const minY = Math.max(20, Math.min(gTop, boundsH - 20));
    const maxY = Math.max(minY + 1, Math.min(gBottom, boundsH - 16));
    return { minX, maxX, minY, maxY };
  }

  function clampActor(actor) {
    const { minX, maxX, minY, maxY } = getBounds();
    actor.x = Math.max(minX, Math.min(maxX, actor.x));
    actor.y = Math.max(minY, Math.min(maxY, actor.y));
  }

  function pickRoamTarget(actor) {
    const { minX, maxX, minY, maxY } = getBounds();
    actor.tx = randRange(minX, maxX);
    actor.ty = randRange(minY, maxY);
  }

  function syncActors(list) {
    const incoming = Array.isArray(list) ? list : [];
    const seen = new Set();

    for (const item of incoming) {
      seen.add(item.id);
      const existing = actors.get(item.id);
      if (existing) {
        existing.homeX = item.homeX;
        existing.homeY = item.homeY;
        if (existing.mode === 'home') {
          existing.tx = item.homeX;
          existing.ty = item.homeY;
        }
      } else {
        const startX = item.x !== undefined ? item.x : item.homeX;
        const startY = item.y !== undefined ? item.y : item.homeY;
        const actor = {
          id: item.id,
          x: startX,
          y: startY,
          tx: lifeMode ? null : item.homeX,
          ty: lifeMode ? null : item.homeY,
          homeX: item.homeX,
          homeY: item.homeY,
          pausedUntil: lifeMode ? clockMs + randRange(150, 900) : 0,
          mode: pinnedId === item.id ? 'pinned' : lifeMode ? 'roam' : 'home',
          partner: null,
          bubble: null,
          bubbleUntil: 0,
          facing: 1,
          moving: false,
        };
        clampActor(actor);
        actors.set(item.id, actor);
      }
    }

    for (const id of actors.keys()) {
      if (!seen.has(id)) {
        actors.delete(id);
        if (pinnedId === id) pinnedId = null;
      }
    }
  }

  function setBounds(nextW, nextH, nextGroundTop, nextGroundBottom) {
    boundsW = Math.max(120, Number(nextW) || boundsW);
    boundsH = Math.max(80, Number(nextH) || boundsH);
    if (typeof nextGroundTop === 'number') gTop = nextGroundTop;
    if (typeof nextGroundBottom === 'number') gBottom = Math.max(gTop + 4, nextGroundBottom);
    for (const actor of actors.values()) {
      if (actor.mode !== 'pinned') {
        clampActor(actor);
      }
    }
  }

  function setPinned(nextId) {
    const prevId = pinnedId;
    pinnedId = nextId ?? null;
    if (prevId && prevId !== pinnedId) {
      const prevActor = actors.get(prevId);
      if (prevActor) {
        prevActor.mode = lifeMode ? 'roam' : 'home';
        if (!lifeMode) {
          prevActor.tx = prevActor.homeX;
          prevActor.ty = prevActor.homeY;
        } else {
          prevActor.pausedUntil = clockMs + 200;
        }
      }
    }
    if (pinnedId) {
      const target = actors.get(pinnedId);
      if (target) {
        target.mode = 'pinned';
        target.partner = null;
        target.bubble = null;
        target.moving = false;
      }
    }
  }

  function setLifeMode(on) {
    lifeMode = Boolean(on);
    for (const actor of actors.values()) {
      if (actor.id === pinnedId && lifeMode) {
        actor.mode = 'pinned';
        continue;
      }
      if (!lifeMode) {
        actor.mode = 'home';
        actor.tx = actor.homeX;
        actor.ty = actor.homeY;
        actor.partner = null;
        actor.bubble = null;
      } else {
        actor.mode = 'roam';
        actor.tx = null;
        actor.ty = null;
        actor.pausedUntil = clockMs + randRange(100, 600);
      }
    }
  }

  function findNearestRoamPartner(actor) {
    let best = null;
    let bestDist = Infinity;
    for (const other of actors.values()) {
      if (other.id === actor.id) continue;
      if (other.mode !== 'roam' || other.partner) continue;
      const d = Math.hypot(other.x - actor.x, other.y - actor.y);
      if (d < bestDist) {
        bestDist = d;
        best = other;
      }
    }
    return best;
  }

  function moveToward(actor, tx, ty, speedDt) {
    const dx = tx - actor.x;
    const dy = ty - actor.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.1) {
      actor.facing = dx >= 0 ? 1 : -1;
    }
    if (dist <= 1 || speedDt >= dist) {
      actor.x = tx;
      actor.y = ty;
      actor.moving = dist > 0.2;
      return true;
    }
    actor.x += (dx / dist) * speedDt;
    actor.y += (dy / dist) * speedDt;
    actor.moving = true;
    return false;
  }

  function separateActors() {
    const list = [...actors.values()];
    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          const aAtHome = a.mode === 'home' && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= 2;
          const bAtHome = b.mode === 'home' && Math.hypot(b.x - b.homeX, b.y - b.homeY) <= 2;
          if (aAtHome && bAtHome) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= minSeparation) continue;

          let nx = dist > 0.001 ? dx / dist : (a.id < b.id ? 1 : -1);
          let ny = dist > 0.001 ? dy / dist : 0;
          // Prevent vertical wall clamping from nullifying pure vertical separation
          if (Math.abs(dx) < 4) {
            nx = a.id < b.id ? 0.8 : -0.8;
            ny = ny >= 0 ? 0.6 : -0.6;
          }
          const push = minSeparation - dist + 0.25;

          if (a.mode === 'pinned' && b.mode !== 'pinned') {
            b.x += nx * push;
            b.y += ny * push;
            clampActor(b);
          } else if (b.mode === 'pinned' && a.mode !== 'pinned') {
            a.x -= nx * push;
            a.y -= ny * push;
            clampActor(a);
          } else if (a.mode !== 'pinned' && b.mode !== 'pinned') {
            a.x -= nx * push * 0.5;
            a.y -= ny * push * 0.5;
            b.x += nx * push * 0.5;
            b.y += ny * push * 0.5;
            clampActor(a);
            clampActor(b);
          }
        }
      }
    }
  }

  function step(dtMs) {
    const dt = Math.max(0, Number(dtMs) || 0);
    clockMs += dt;
    const speedDt = ROAM_SPEED_PX_MS * dt;

    for (const actor of actors.values()) {
      if (actor.bubble && clockMs >= actor.bubbleUntil) {
        actor.bubble = null;
      }

      if (actor.mode === 'pinned') {
        actor.moving = false;
        continue;
      }

      if (actor.mode === 'home') {
        const arrived = moveToward(actor, actor.homeX, actor.homeY, speedDt);
        if (arrived) actor.moving = false;
        continue;
      }

      if (actor.mode === 'chat') {
        actor.moving = false;
        if (clockMs >= actor.pausedUntil) {
          actor.mode = 'roam';
          actor.partner = null;
          actor.tx = null;
          actor.ty = null;
          actor.pausedUntil = clockMs + randRange(250, 700);
        }
        continue;
      }

      // mode === 'roam'
      if (actor.partner) {
        const p = actors.get(actor.partner);
        if (!p || p.mode === 'pinned' || p.mode === 'home') {
          actor.partner = null;
          actor.moving = false;
        } else {
          const dist = Math.hypot(p.x - actor.x, p.y - actor.y);
          if (dist <= 30) {
            const chatDur = randRange(1500, 3000);
            actor.mode = 'chat';
            p.mode = 'chat';
            actor.pausedUntil = clockMs + chatDur;
            p.pausedUntil = clockMs + chatDur;
            actor.facing = p.x >= actor.x ? 1 : -1;
            p.facing = -actor.facing;
            actor.bubble = CHAT_BUBBLES[Math.floor(rand() * CHAT_BUBBLES.length)];
            actor.bubbleUntil = clockMs + chatDur;
            actor.partner = null;
            p.partner = null;
            actor.moving = false;
            p.moving = false;
          } else {
            moveToward(actor, p.x, p.y, speedDt);
          }
          continue;
        }
      }

      if (clockMs < actor.pausedUntil) {
        actor.moving = false;
        continue;
      }

      if (actor.tx === null || actor.ty === null) {
        if (rand() < 0.25) {
          const nearest = findNearestRoamPartner(actor);
          if (nearest) {
            actor.partner = nearest.id;
            continue;
          }
        }
        pickRoamTarget(actor);
      }

      const reached = moveToward(actor, actor.tx, actor.ty, speedDt);
      if (reached) {
        actor.tx = null;
        actor.ty = null;
        actor.moving = false;
        actor.pausedUntil = clockMs + randRange(600, 2200);
      }
    }

    separateActors();

    return [...actors.values()].map((a) => ({
      id: a.id,
      x: a.x,
      y: a.y,
      moving: a.moving,
      facing: a.facing,
      bubble: a.bubble,
    }));
  }

  function allHome() {
    for (const actor of actors.values()) {
      if (Math.hypot(actor.x - actor.homeX, actor.y - actor.homeY) > 1) {
        return false;
      }
    }
    return true;
  }

  return {
    syncActors,
    setBounds,
    setPinned,
    setLifeMode,
    step,
    allHome,
  };
}
