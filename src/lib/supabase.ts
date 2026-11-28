import type { SavedSession } from "@/components/Sidebar";

let cloudDisabled = false;

export async function loadSessionsFromSupabase(): Promise<SavedSession[] | null> {
  if (cloudDisabled) return null;
  try {
    const res = await fetch("/api/sessions", { method: "GET" });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.cloudEnabled) {
      cloudDisabled = true;
      return null;
    }
    return Array.isArray(data.sessions) ? (data.sessions as SavedSession[]) : null;
  } catch {
    return null;
  }
}

export async function saveSessionToSupabase(session: SavedSession): Promise<void> {
  if (cloudDisabled) return;
  try {
    const res = await fetch("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(session),
    });
    if (res.ok) {
      const data = await res.json();
      if (!data?.cloudEnabled) cloudDisabled = true;
    }
  } catch {
    // Fallback silently to localStorage
  }
}

export async function deleteSessionFromSupabase(id: string): Promise<void> {
  if (cloudDisabled) return;
  try {
    await fetch(`/api/sessions?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch {
    // Fallback silently to localStorage
  }
}

export async function clearSessionsFromSupabase(): Promise<void> {
  if (cloudDisabled) return;
  try {
    await fetch("/api/sessions", { method: "DELETE" });
  } catch {
    // Fallback silently to localStorage
  }
}
