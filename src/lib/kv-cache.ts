export interface SessionMemoryEntry {
  sessionId: string;
  lastTopic?: string;
  lastAttachmentNames?: string[];
  lastAttachmentSummary?: string;
  lastAssistantReply?: string;
  recentUserPrompts: string[];
  updatedAt: number;
}

const memoryKvStore = new Map<string, SessionMemoryEntry>();
const responseKvCache = new Map<string, { value: unknown; expiresAt: number }>();

const MAX_MEMORY_ENTRIES = 500;
const RESPONSE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function getSessionMemory(sessionId: string): SessionMemoryEntry | null {
  if (!sessionId) return null;
  return memoryKvStore.get(sessionId) || null;
}

export function setSessionMemory(
  sessionId: string,
  patch: Partial<SessionMemoryEntry>
): SessionMemoryEntry {
  const key = sessionId || "default";
  const existing = memoryKvStore.get(key) || {
    sessionId: key,
    recentUserPrompts: [],
    updatedAt: Date.now(),
  };

  const merged: SessionMemoryEntry = {
    ...existing,
    ...patch,
    recentUserPrompts: patch.recentUserPrompts ?? existing.recentUserPrompts,
    updatedAt: Date.now(),
  };

  if (memoryKvStore.size >= MAX_MEMORY_ENTRIES && !memoryKvStore.has(key)) {
    const oldestKey = memoryKvStore.keys().next().value;
    if (oldestKey) memoryKvStore.delete(oldestKey);
  }

  memoryKvStore.set(key, merged);
  return merged;
}

export function getResponseCache<T>(key: string): T | null {
  const hit = responseKvCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    responseKvCache.delete(key);
    return null;
  }
  return hit.value as T;
}

export function setResponseCache(key: string, value: unknown, ttlMs = RESPONSE_TTL_MS) {
  if (responseKvCache.size >= 300) {
    const oldest = responseKvCache.keys().next().value;
    if (oldest) responseKvCache.delete(oldest);
  }
  responseKvCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}
