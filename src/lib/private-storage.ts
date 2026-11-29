"use client";

/**
 * Learner data storage with a guest rule: **without login nothing is saved permanently** — nothing on
 * the server and nothing that outlives the browser tab. Guests' chats, results, drafts and notices
 * live in sessionStorage: they survive a page reload but are deleted automatically when the tab
 * (or browser) is closed. Signed-in learners keep their data in localStorage (and Supabase).
 *
 * UI preferences (theme, reader voice) are not learner data and are stored separately.
 */
let signedIn = false;
const memory = new Map<string, string>();

/** Keys that hold learner data (chats, results, drafts, notices, review tokens). */
const DATA_KEY = /^(counsellor_sessions_|counsellor_active_session_|cc_notices_|cc_assessment_draft_|cc_review_tokens)/;

export function setSignedIn(v: boolean) {
  if (signedIn && !v) {
    // Logging out starts a clean guest tab.
    memory.clear();
    clearGuestTab();
  }
  signedIn = v;
  if (!v) purgeGuestData();
}

function clearGuestTab() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && DATA_KEY.test(k)) sessionStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

export const isSignedIn = () => signedIn;

/** Remove guest data an older app version left in permanent storage (localStorage). */
export function purgeGuestData() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k) continue;
      const guestKey = /_guest$/.test(k) || /^cc_assessment_draft_/.test(k) || k === "cc_review_tokens";
      if (DATA_KEY.test(k) && guestKey) localStorage.removeItem(k);
    }
  } catch {
    // storage unavailable: nothing to purge
  }
}

export const privateStore = {
  get(key: string): string | null {
    try {
      return (signedIn ? localStorage : sessionStorage).getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key: string, value: string) {
    try {
      (signedIn ? localStorage : sessionStorage).setItem(key, value);
    } catch {
      memory.set(key, value); // storage blocked or full: keep it for this page view
    }
  },
  remove(key: string) {
    memory.delete(key);
    try {
      (signedIn ? localStorage : sessionStorage).removeItem(key);
    } catch {
      // ignore
    }
  },
};
