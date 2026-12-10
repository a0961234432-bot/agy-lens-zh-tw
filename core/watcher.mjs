import fs from 'node:fs';
import path from 'node:path';
import {
  assertSafeConversationId,
  assertSafeFlavor,
  discoverFlavors,
  resolveConversationDir,
} from './paths.mjs';

function statDbSignature(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

function statWatchedSignature(targetPath) {
  try {
    const st = fs.statSync(targetPath);
    return `${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

function captureWatchedStats(resolved) {
  if (!resolved) return null;
  return {
    transcript: statWatchedSignature(resolved.transcriptPath),
    messagesDir: statWatchedSignature(resolved.messagesDir),
    messagesRead: statWatchedSignature(path.join(resolved.messagesDir, 'read.json')),
    subagentsDir: statWatchedSignature(resolved.subagentsDir),
  };
}

export function createWatcher({ geminiRoot, intervalMs = 1500, onChange, watchedConversation } = {}) {
  const safeIntervalMs = Math.max(100, Number(intervalMs) || 1500);
  const dbState = new Map(); // flavor -> { db: sig|null, wal: sig|null }
  let dbInitialized = false;

  let watched = null; // { flavor, conversationId, resolved }
  let watchedStats = null;
  let watchedInitialized = false;
  let timer = null;

  function emit(events, event) {
    events.push(event);
    if (typeof onChange === 'function') {
      onChange(event);
    }
  }

  function setWatchedConversation(flavorOrSpec, maybeConversationId) {
    let flavor = flavorOrSpec;
    let conversationId = maybeConversationId;

    if (flavorOrSpec && typeof flavorOrSpec === 'object') {
      flavor = flavorOrSpec.flavor;
      conversationId = flavorOrSpec.conversationId;
    }

    if (!flavor || !conversationId) {
      watched = null;
      watchedStats = null;
      watchedInitialized = false;
      return null;
    }

    assertSafeFlavor(flavor);
    assertSafeConversationId(conversationId);
    const resolved = resolveConversationDir(flavor, conversationId, geminiRoot);
    watched = { flavor, conversationId, resolved };
    watchedStats = captureWatchedStats(resolved);
    watchedInitialized = true;
    return resolved;
  }

  if (watchedConversation && watchedConversation.flavor && watchedConversation.conversationId) {
    setWatchedConversation(watchedConversation.flavor, watchedConversation.conversationId);
  }

  function pollOnce() {
    const nowIso = new Date().toISOString();
    const events = [];

    const flavors = discoverFlavors(geminiRoot);
    for (const f of flavors) {
      const nextDb = statDbSignature(f.dbPath);
      const nextWal = statDbSignature(f.walPath);
      const prev = dbState.get(f.flavor);

      if (!dbInitialized || !prev) {
        dbState.set(f.flavor, { db: nextDb, wal: nextWal });
      } else if (prev.db !== nextDb || prev.wal !== nextWal) {
        dbState.set(f.flavor, { db: nextDb, wal: nextWal });
        emit(events, {
          type: 'db_changed',
          flavor: f.flavor,
          timestamp: nowIso,
        });
      }
    }
    dbInitialized = true;

    if (watched) {
      const nextWatched = captureWatchedStats(watched.resolved);
      if (!watchedInitialized || !watchedStats) {
        watchedStats = nextWatched;
        watchedInitialized = true;
      } else {
        if (watchedStats.transcript !== nextWatched.transcript) {
          emit(events, {
            type: 'transcript_changed',
            flavor: watched.flavor,
            conversationId: watched.conversationId,
            timestamp: nowIso,
          });
        }
        if (
          watchedStats.messagesDir !== nextWatched.messagesDir ||
          watchedStats.messagesRead !== nextWatched.messagesRead
        ) {
          emit(events, {
            type: 'messages_changed',
            flavor: watched.flavor,
            conversationId: watched.conversationId,
            timestamp: nowIso,
          });
        }
        if (watchedStats.subagentsDir !== nextWatched.subagentsDir) {
          emit(events, {
            type: 'subagents_changed',
            flavor: watched.flavor,
            conversationId: watched.conversationId,
            timestamp: nowIso,
          });
        }
        watchedStats = nextWatched;
      }
    }

    return events;
  }

  function start() {
    if (timer) return;
    if (!dbInitialized) {
      pollOnce();
    }
    timer = setInterval(() => {
      try {
        pollOnce();
      } catch {
        // Ignore transient stat errors during active writes.
      }
    }, safeIntervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    pollOnce,
    setWatchedConversation,
  };
}
