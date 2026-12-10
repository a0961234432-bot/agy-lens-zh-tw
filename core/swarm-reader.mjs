import fs from 'node:fs';
import path from 'node:path';
import {
  assertSafeConversationId,
  assertSafeFlavor,
  discoverFlavors,
  resolveConversationDir,
} from './paths.mjs';

function safeReadJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function computeDisplayName(node) {
  const title = typeof node.title === 'string' ? node.title.trim() : '';
  if (title) return title;

  const role = typeof node.role === 'string' ? node.role.trim() : '';
  const typeName = typeof node.typeName === 'string' ? node.typeName.trim() : '';
  if (role && typeName) return `${role} (${typeName})`;
  if (role) return role;
  if (typeName) return typeName;

  const agentName = typeof node.agent_name === 'string' ? node.agent_name.trim() : '';
  if (agentName) return agentName;

  return String(node.conversationId || '').slice(0, 8);
}

export function buildSubagentHierarchy({ conversations = [], rootId, geminiRoot, flavor } = {}) {
  if (flavor) {
    assertSafeFlavor(flavor);
  }
  if (rootId) {
    assertSafeConversationId(rootId);
  }

  let cachedFlavors = null;
  function getBrainFlavors() {
    if (!cachedFlavors) {
      cachedFlavors = discoverFlavors(geminiRoot).filter((f) => f.brainExists);
    }
    return cachedFlavors;
  }

  function findConvDir(convId, preferredFlavor) {
    try {
      assertSafeConversationId(convId);
    } catch {
      return null;
    }

    const candidates = [];
    if (preferredFlavor) candidates.push(preferredFlavor);
    if (flavor && flavor !== preferredFlavor) candidates.push(flavor);

    for (const fl of candidates) {
      try {
        const resolved = resolveConversationDir(fl, convId, geminiRoot);
        if (fs.existsSync(resolved.convDir)) {
          return resolved;
        }
      } catch {
        // Ignore invalid/forbidden flavor on fallback lookup.
      }
    }

    for (const f of getBrainFlavors()) {
      if (candidates.includes(f.flavor)) continue;
      try {
        const resolved = resolveConversationDir(f.flavor, convId, geminiRoot);
        if (fs.existsSync(resolved.convDir)) {
          return resolved;
        }
      } catch {
        // Skip invalid path.
      }
    }

    return null;
  }

  const nodeMap = new Map();
  const edgeMap = new Map(); // key: `${parentId}=>${childId}`
  const adj = new Map(); // parentId -> Map<childId, edgeObj>
  const scannedSubagents = new Set();

  function getOrCreateNode(convId) {
    if (!nodeMap.has(convId)) {
      nodeMap.set(convId, {
        conversationId: convId,
        title: '',
        status: '',
        agent_name: '',
        role: '',
        typeName: '',
        state: '',
        spawnStepIndex: null,
        parentId: null,
        flavor: flavor || null,
        nesting_depth: 0,
        step_count: 0,
        killed: false,
        not_fully_idle: false,
        lastModifiedTimeMs: null,
        workspaceUris: [],
        sources: [],
        displayName: convId.slice(0, 8),
      });
    }
    return nodeMap.get(convId);
  }

  function addSource(node, sourceName) {
    if (!node.sources.includes(sourceName)) {
      node.sources.push(sourceName);
    }
  }

  function addEdge(parentId, childId, sourceName, extra = {}) {
    if (!parentId || !childId || parentId === childId) return;
    getOrCreateNode(parentId);
    const childNode = getOrCreateNode(childId);
    if (!childNode.parentId) {
      childNode.parentId = parentId;
    }

    const key = `${parentId}=>${childId}`;
    let edge = edgeMap.get(key);
    if (!edge) {
      edge = {
        from: parentId,
        to: childId,
        parentId,
        childId,
        sources: [],
        spawnStepIndex: extra.spawnStepIndex ?? null,
        cycleDetected: false,
      };
      edgeMap.set(key, edge);
      if (!adj.has(parentId)) adj.set(parentId, new Map());
      adj.get(parentId).set(childId, edge);
    } else if (edge.spawnStepIndex === null && extra.spawnStepIndex !== undefined) {
      edge.spawnStepIndex = extra.spawnStepIndex;
    }

    if (!edge.sources.includes(sourceName)) {
      edge.sources.push(sourceName);
    }
  }

  // Sources 1 & 2: conversation_summaries.parent_conversation_id & conversation_parents
  for (const row of Array.isArray(conversations) ? conversations : []) {
    const convId = row?.conversation_id || row?.conversationId;
    if (!convId || typeof convId !== 'string') continue;

    const node = getOrCreateNode(convId);
    if (row.title) node.title = row.title;
    if (row.status !== undefined) node.status = row.status || '';
    if (row.agent_name) node.agent_name = row.agent_name;
    if (row.flavor) node.flavor = row.flavor;
    if (typeof row.nesting_depth === 'number') node.nesting_depth = row.nesting_depth;
    if (typeof row.step_count === 'number') node.step_count = row.step_count;
    if (row.killed !== undefined) node.killed = Boolean(row.killed);
    if (row.not_fully_idle !== undefined) node.not_fully_idle = Boolean(row.not_fully_idle);
    if (row.lastModifiedTimeMs !== undefined) node.lastModifiedTimeMs = row.lastModifiedTimeMs;
    if (Array.isArray(row.workspace_uris) && row.workspace_uris.length > 0) {
      node.workspaceUris = row.workspace_uris;
    } else if (Array.isArray(row.workspaceUris) && row.workspaceUris.length > 0) {
      node.workspaceUris = row.workspaceUris;
    }
    if (row.role) node.role = row.role;
    if (row.typeName) node.typeName = row.typeName;
    addSource(node, 'conversation_summaries');

    const directParent =
      typeof row.parent_conversation_id === 'string' ? row.parent_conversation_id.trim() : '';
    const tableParent =
      typeof row.parent_id === 'string'
        ? row.parent_id.trim()
        : typeof row.parentId === 'string'
          ? row.parentId.trim()
          : '';

    if (directParent) {
      addEdge(directParent, convId, 'parent_conversation_id');
    }
    if (tableParent) {
      addEdge(tableParent, convId, 'conversation_parents');
    }
  }

  // Source 3: <parentConvDir>/.system_generated/subagents/*.json (BFS/queue for nested subagents)
  const scanQueue = [];
  if (rootId) scanQueue.push(rootId);
  for (const id of nodeMap.keys()) {
    if (id !== rootId) scanQueue.push(id);
  }

  while (scanQueue.length > 0) {
    const parentId = scanQueue.shift();
    if (scannedSubagents.has(parentId)) continue;
    scannedSubagents.add(parentId);

    const parentNode = nodeMap.get(parentId);
    const resolved = findConvDir(parentId, parentNode?.flavor);
    if (!resolved) continue;

    if (parentNode && !parentNode.flavor) {
      parentNode.flavor = resolved.flavor;
    }

    let entries;
    try {
      entries = fs.readdirSync(resolved.subagentsDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const data = safeReadJson(path.join(resolved.subagentsDir, entry.name));
      if (!data || typeof data !== 'object') continue;

      const childId =
        typeof data.conversationId === 'string' && data.conversationId.trim()
          ? data.conversationId.trim()
          : entry.name.slice(0, -'.json'.length);
      if (!childId) continue;

      const childNode = getOrCreateNode(childId);
      if (!childNode.flavor) childNode.flavor = resolved.flavor;
      if (data.subagentDescriptor && typeof data.subagentDescriptor === 'object') {
        if (data.subagentDescriptor.typeName) childNode.typeName = data.subagentDescriptor.typeName;
        if (data.subagentDescriptor.role) childNode.role = data.subagentDescriptor.role;
      }
      if (data.state) childNode.state = data.state;
      if (typeof data.spawnStepIndex === 'number') childNode.spawnStepIndex = data.spawnStepIndex;
      if (Array.isArray(data.workspaceUris) && childNode.workspaceUris.length === 0) {
        childNode.workspaceUris = data.workspaceUris;
      }
      addSource(childNode, 'subagents_json');

      addEdge(parentId, childId, 'subagents_json', {
        spawnStepIndex: typeof data.spawnStepIndex === 'number' ? data.spawnStepIndex : null,
      });

      if (!scannedSubagents.has(childId)) {
        scanQueue.push(childId);
      }
    }
  }

  // Finalize displayNames on all nodes.
  for (const node of nodeMap.values()) {
    node.displayName = computeDisplayName(node);
  }

  const effectiveRootId = rootId || null;
  if (!effectiveRootId) {
    const allNodes = [...nodeMap.values()];
    const allEdges = [...edgeMap.values()];
    return {
      rootId: null,
      nodes: allNodes,
      edges: allEdges,
      tree: null,
    };
  }

  getOrCreateNode(effectiveRootId);
  nodeMap.get(effectiveRootId).displayName = computeDisplayName(nodeMap.get(effectiveRootId));

  const visited = new Set();
  const ancestors = new Set();
  const nodes = [];
  const edges = [];

  function dfs(currentId) {
    visited.add(currentId);
    ancestors.add(currentId);

    const node = nodeMap.get(currentId);
    nodes.push(node);

    const childEdges = [...(adj.get(currentId)?.values() || [])].sort((a, b) => {
      const sa = typeof a.spawnStepIndex === 'number' ? a.spawnStepIndex : Number.MAX_SAFE_INTEGER;
      const sb = typeof b.spawnStepIndex === 'number' ? b.spawnStepIndex : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return a.childId.localeCompare(b.childId);
    });

    const children = [];
    for (const edge of childEdges) {
      if (ancestors.has(edge.childId)) {
        edges.push({ ...edge, cycleDetected: true });
        continue;
      }
      if (visited.has(edge.childId)) {
        edges.push({ ...edge, cycleDetected: false });
        continue;
      }
      edges.push({ ...edge, cycleDetected: false });
      children.push(dfs(edge.childId));
    }

    ancestors.delete(currentId);
    return {
      ...node,
      children,
    };
  }

  const tree = dfs(effectiveRootId);

  return {
    rootId: effectiveRootId,
    nodes,
    edges,
    tree,
  };
}

export function readMessages(convDir) {
  if (!convDir || typeof convDir !== 'string') {
    return { available: false, reason: 'NO_MESSAGES_DIR', unreadCount: 0, messages: [] };
  }

  const messagesDir = path.join(convDir, '.system_generated', 'messages');
  let stat;
  try {
    stat = fs.statSync(messagesDir);
  } catch {
    return { available: false, reason: 'NO_MESSAGES_DIR', unreadCount: 0, messages: [] };
  }
  if (!stat.isDirectory()) {
    return { available: false, reason: 'NO_MESSAGES_DIR', unreadCount: 0, messages: [] };
  }

  const readJsonPath = path.join(messagesDir, 'read.json');
  const parsedReadMap = safeReadJson(readJsonPath);
  const readMap = parsedReadMap && typeof parsedReadMap === 'object' ? parsedReadMap : {};

  let entries;
  try {
    entries = fs.readdirSync(messagesDir, { withFileTypes: true });
  } catch {
    return { available: false, reason: 'NO_MESSAGES_DIR', unreadCount: 0, messages: [] };
  }

  const messages = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'read.json') {
      continue;
    }

    const msg = safeReadJson(path.join(messagesDir, entry.name));
    if (!msg || typeof msg !== 'object') {
      continue;
    }

    const id = msg.id || entry.name.slice(0, -'.json'.length);
    const read = Boolean(readMap[id]);
    const tsMs = typeof msg.timestamp === 'string' ? Date.parse(msg.timestamp) : NaN;

    messages.push({
      ...msg,
      id,
      read,
      _tsMs: Number.isFinite(tsMs) ? tsMs : 0,
    });
  }

  messages.sort((a, b) => {
    if (a._tsMs !== b._tsMs) return a._tsMs - b._tsMs;
    return String(a.id).localeCompare(String(b.id));
  });

  const cleanMessages = messages.map(({ _tsMs, ...rest }) => rest);
  const unreadCount = cleanMessages.reduce((count, m) => (m.read ? count : count + 1), 0);

  return {
    available: true,
    unreadCount,
    messages: cleanMessages,
  };
}

export function readSwarm(convDir) {
  if (!convDir || typeof convDir !== 'string') {
    return { available: false, reason: 'NO_SWARM_DIR', swarm: null, members: [], plan: null, board: [] };
  }

  const swarmDir = path.join(convDir, '.system_generated', 'swarm');
  let stat;
  try {
    stat = fs.statSync(swarmDir);
  } catch {
    return { available: false, reason: 'NO_SWARM_DIR', swarm: null, members: [], plan: null, board: [] };
  }
  if (!stat.isDirectory()) {
    return { available: false, reason: 'NO_SWARM_DIR', swarm: null, members: [], plan: null, board: [] };
  }

  const swarm = safeReadJson(path.join(swarmDir, 'swarm.json'));
  const rawMembers = safeReadJson(path.join(swarmDir, 'members.json'));
  const members = Array.isArray(rawMembers)
    ? rawMembers
    : Array.isArray(rawMembers?.members)
      ? rawMembers.members
      : [];
  const plan = safeReadJson(path.join(swarmDir, 'plan.json'));

  const board = [];
  const boardPath = path.join(swarmDir, 'board.jsonl');
  try {
    const rawBoard = fs.readFileSync(boardPath, 'utf8');
    for (const line of rawBoard.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        board.push(JSON.parse(trimmed));
      } catch {
        // Skip malformed board entry without crashing.
      }
    }
  } catch {
    // board.jsonl is optional.
  }

  return {
    available: true,
    swarm,
    members,
    plan,
    board,
  };
}
