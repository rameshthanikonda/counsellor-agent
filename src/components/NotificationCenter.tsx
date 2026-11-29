"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { privateStore } from "@/lib/private-storage";
import { Bell, BellRing, CalendarClock, CheckCheck, ClipboardCheck, FileText, Sparkles, X, Zap } from "lucide-react";
import { Notice, NoticeKind } from "@/lib/notifications";

const ICON: Record<NoticeKind, React.ReactNode> = {
  exam: <CalendarClock className="w-4 h-4" />,
  deadline: <CalendarClock className="w-4 h-4" />,
  review: <ClipboardCheck className="w-4 h-4" />,
  report: <FileText className="w-4 h-4" />,
  nudge: <Sparkles className="w-4 h-4" />,
  automation: <Zap className="w-4 h-4" />,
};

interface Stored {
  read: string[];
  dismissed: string[];
  /** First time each notice was seen, for "2h ago" labels. */
  seen: Record<string, number>;
}

const EMPTY: Stored = { read: [], dismissed: [], seen: {} };

function load(key: string): Stored {
  try {
    const raw = privateStore.get(key);
    if (!raw) return EMPTY;
    const v = JSON.parse(raw) as Partial<Stored>;
    return { read: v.read || [], dismissed: v.dismissed || [], seen: v.seen || {} };
  } catch {
    return EMPTY;
  }
}

function ago(ts: number, now: number): string {
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export default function NotificationCenter({
  notices,
  storageKey,
  onAction,
  onOpen,
}: {
  notices: Notice[];
  storageKey: string;
  onAction: (n: Notice) => void;
  onOpen: (target: NonNullable<Notice["open"]>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [store, setStore] = useState<Stored>(EMPTY);
  const [toast, setToast] = useState<Notice | null>(null);
  const [now, setNow] = useState(0); // set when the panel opens (no clock reads during prerender)
  const [desktop, setDesktop] = useState<NotificationPermission | "unsupported">("default");
  const ref = useRef<HTMLDivElement>(null);
  const loadedKey = useRef<string | null>(null);
  const announced = useRef<Set<string>>(new Set());

  // Load per-owner state; everything visible at load time counts as already announced (no toast storm).
  useEffect(() => {
    const s = load(storageKey);
    loadedKey.current = storageKey;
    announced.current = new Set(notices.map((n) => n.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore(s);
    setDesktop(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const persist = (next: Stored) => {
    setStore(next);
    try {
      privateStore.set(storageKey, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
  };

  const visible = useMemo(() => notices.filter((n) => !store.dismissed.includes(n.id)), [notices, store.dismissed]);
  const unread = visible.filter((n) => !store.read.includes(n.id));

  // Record first-seen time, and announce genuinely new notices (toast + optional desktop alert).
  useEffect(() => {
    if (loadedKey.current !== storageKey) return;
    const fresh = visible.filter((n) => !store.seen[n.id]);
    if (fresh.length) {
      const seen = { ...store.seen };
      for (const n of fresh) seen[n.id] = Date.now();
      // Syncs first-seen times to storage (external system).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      persist({ ...store, seen });
    }
    const incoming = unread.filter((n) => !announced.current.has(n.id));
    if (incoming.length) {
      for (const n of incoming) announced.current.add(n.id);
      const top = incoming[0];
      setToast(top);
      if (desktop === "granted" && document.visibilityState === "hidden") {
        try {
          new Notification(top.title, { body: top.body, tag: top.id, icon: "/icon.svg" });
        } catch {
          // ignore
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible.map((n) => n.id).join("|"), storageKey]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const markAllRead = () => persist({ ...store, read: Array.from(new Set([...store.read, ...visible.map((n) => n.id)])) });
  const markRead = (id: string) => !store.read.includes(id) && persist({ ...store, read: [...store.read, id] });
  const dismiss = (id: string) => persist({ ...store, dismissed: [...store.dismissed, id] });

  const activate = (n: Notice) => {
    markRead(n.id);
    setOpen(false);
    setToast(null);
    if (n.open) onOpen(n.open);
    else if (n.action) onAction(n);
  };

  const enableDesktop = async () => {
    if (typeof Notification === "undefined") return;
    setDesktop(await Notification.requestPermission());
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative w-9 h-9 rounded-full flex items-center justify-center text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
        aria-label={unread.length ? `Notifications, ${unread.length} unread` : "Notifications"}
        aria-expanded={open}
      >
        {unread.length ? <BellRing className="w-[18px] h-[18px]" /> : <Bell className="w-[18px] h-[18px]" />}
        {unread.length > 0 && (
          <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-500 text-[10px] font-semibold text-zinc-950 flex items-center justify-center tabular-nums">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[min(380px,calc(100vw-24px))] rounded-2xl border border-zinc-800 bg-zinc-900 shadow-[0_12px_40px_rgba(0,0,0,0.45)] z-40 overflow-hidden animate-fade-up">
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
            <div className="text-sm font-semibold text-zinc-100">Notifications</div>
            {unread.length > 0 && (
              <button type="button" onClick={markAllRead} className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer">
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[60vh] overflow-y-auto">
            {visible.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <Bell className="w-6 h-6 mx-auto text-zinc-600" />
                <div className="mt-2 text-sm text-zinc-300">You&apos;re all caught up</div>
                <div className="mt-1 text-xs text-zinc-500">Exam countdowns, quarterly reviews and counsellor decisions will appear here.</div>
              </div>
            ) : (
              <ul>
                {visible.map((n) => {
                  const isUnread = !store.read.includes(n.id);
                  return (
                    <li key={n.id} className="group relative border-b border-zinc-800/70 last:border-0">
                      <button type="button" onClick={() => activate(n)} className="w-full flex gap-3 px-4 py-3 text-left hover:bg-zinc-800/60 transition cursor-pointer">
                        <span
                          className={`mt-0.5 w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${
                            n.priority >= 80 ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {ICON[n.kind]}
                        </span>
                        <span className="min-w-0 flex-1 pr-5">
                          <span className="flex items-center gap-2">
                            <span className={`text-sm truncate ${isUnread ? "font-semibold text-zinc-50" : "text-zinc-300"}`}>{n.title}</span>
                            {isUnread && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-label="unread" />}
                          </span>
                          <span className="block mt-0.5 text-xs text-zinc-400 leading-relaxed">{n.body}</span>
                          <span className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-500">
                            {store.seen[n.id] ? ago(store.seen[n.id], now) : "just now"}
                            {(n.action || n.open) && (
                              <span className="text-emerald-400 font-medium">· {n.action?.label || "Open"}</span>
                            )}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismiss(n.id)}
                        className="absolute right-2.5 top-3 p-1 rounded-md text-zinc-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-zinc-100 hover:bg-zinc-700 transition cursor-pointer"
                        aria-label={`Dismiss ${n.title}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {desktop !== "unsupported" && desktop !== "granted" && (
            <div className="px-4 py-3 border-t border-zinc-800 flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-500">{desktop === "denied" ? "Desktop alerts are blocked in your browser settings." : "Get alerts even when this tab is in the background."}</span>
              {desktop === "default" && (
                <button type="button" onClick={() => void enableDesktop()} className="shrink-0 px-3 py-1.5 rounded-full bg-zinc-100 text-zinc-950 text-xs font-medium hover:bg-white transition cursor-pointer">
                  Turn on
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {toast && !open && (
        <div role="status" className="fixed right-4 top-16 z-50 w-[min(360px,calc(100vw-32px))] rounded-2xl border border-zinc-800 bg-zinc-900 shadow-[0_12px_40px_rgba(0,0,0,0.5)] p-3.5 flex gap-3 animate-fade-up">
          <span className="mt-0.5 w-8 h-8 shrink-0 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">{ICON[toast.kind]}</span>
          <button type="button" onClick={() => activate(toast)} className="min-w-0 flex-1 text-left cursor-pointer">
            <div className="text-sm font-semibold text-zinc-50">{toast.title}</div>
            <div className="mt-0.5 text-xs text-zinc-400 leading-relaxed">{toast.body}</div>
          </button>
          <button type="button" onClick={() => setToast(null)} className="self-start p-1 rounded-md text-zinc-500 hover:text-zinc-100 cursor-pointer" aria-label="Close notification">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
