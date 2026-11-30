"use client";

import React, { useEffect, useState } from "react";
import {
  AudioLines,
  Blocks,
  Code2,
  Database,
  FileSearch,
  Globe,
  Loader2,
  Lock,
  Map,
  Monitor,
  Moon,
  Sun,
  Settings2,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { LearnerProfile } from "@/lib/types";
import { useTheme, ThemeChoice } from "@/lib/theme";
import { READER_SPEEDS, READER_VOICES } from "@/lib/voices";

export type SettingsTab = "general" | "personalization" | "connectors" | "data" | "security" | "developer";

interface Props {
  tab: SettingsTab;
  onTab: (t: SettingsTab) => void;
  onClose: () => void;
  voiceName: string;
  voiceRate: number;
  onVoice: (v: string) => void;
  onVoiceRate: (r: number) => void;
  onPreviewVoice: () => void;
  previewing: boolean;
  plugins: Record<string, boolean>;
  onTogglePlugin: (key: string, next: boolean) => void;
  memoryEnabled: boolean;
  onToggleMemory: (next: boolean) => void;
  profile: LearnerProfile;
  account: { name: string; email?: string; role: string; provider: string } | null;
  onSignIn: () => void;
  onSignOut: () => void;
  /** Called after the account was deleted on the server. */
  onAccountDeleted: (message: string) => void;
  onExportChats: () => void;
  onDeleteAllChats: () => void;
  chatCount: number;
}

const TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: "general", label: "General", icon: <Settings2 className="w-4 h-4" /> },
  { id: "personalization", label: "Personalization", icon: <Sparkles className="w-4 h-4" /> },
  { id: "connectors", label: "Connectors", icon: <Blocks className="w-4 h-4" /> },
  { id: "data", label: "Data controls", icon: <Database className="w-4 h-4" /> },
  { id: "security", label: "Security", icon: <Lock className="w-4 h-4" /> },
  { id: "developer", label: "Insights", icon: <Code2 className="w-4 h-4" /> },
];

const CONNECTORS = [
  { key: "webSearch", name: "Web search", icon: <Globe className="w-4 h-4" />, desc: "Look up this year's exam dates, cut-offs and rankings with cited sources.", data: "Sends the search query only." },
  { key: "docAnalyzer", name: "Document reader", icon: <FileSearch className="w-4 h-4" />, desc: "Read marksheets, CVs and transcripts you attach.", data: "Files are processed for the current reply and not stored on the server." },
  { key: "careerSkills", name: "Career tools", icon: <Wrench className="w-4 h-4" />, desc: "Scholarship matcher, skill-gap analyser and exam planner.", data: "Runs on our servers." },
  { key: "roadmapVisualizer", name: "Path builder", icon: <Map className="w-4 h-4" />, desc: "Personalised 12-month plans with exam dates and progress tracking.", data: "Runs on our servers." },
  { key: "neuralVoice", name: "Natural voice", icon: <AudioLines className="w-4 h-4" />, desc: "Read answers aloud in a natural voice.", data: "Sends answer text to Google's speech model." },
];

function Row({ title, desc, children }: { title: string; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4 border-b border-zinc-800 last:border-0">
      <div className="min-w-0">
        <div className="text-sm text-zinc-100">{title}</div>
        {desc && <div className="mt-0.5 text-xs text-zinc-500 leading-relaxed">{desc}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

const THEME_OPTIONS: { id: ThemeChoice; label: string; icon: React.ReactNode }[] = [
  { id: "dark", label: "Dark", icon: <Moon className="w-4 h-4" /> },
  { id: "light", label: "Light", icon: <Sun className="w-4 h-4" /> },
  { id: "system", label: "System", icon: <Monitor className="w-4 h-4" /> },
];

function AppearanceRow() {
  const { choice, setTheme } = useTheme();
  return (
    <div className="py-4 border-b border-zinc-800">
      <div className="text-sm text-zinc-100">Appearance</div>
      <div className="mt-0.5 text-xs text-zinc-500 leading-relaxed">Dark, light, or follow your device setting.</div>
      <div role="radiogroup" aria-label="Appearance" className="mt-3 grid grid-cols-3 gap-2">
        {THEME_OPTIONS.map((o) => {
          const active = choice === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setTheme(o.id)}
              className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-sm transition cursor-pointer ${
                active ? "border-zinc-100 bg-zinc-800 text-zinc-50" : "border-zinc-800 text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100"
              }`}
            >
              {o.icon}
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer ${on ? "bg-emerald-500" : "bg-zinc-700"}`}
    >
      <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full shadow transition-transform ${on ? "translate-x-4 bg-zinc-950" : "bg-white"}`} />
    </button>
  );
}

const btn = "px-3 py-1.5 rounded-full border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50";
const dangerBtn = "px-3 py-1.5 rounded-full border border-red-500/40 text-sm text-red-400 hover:bg-red-500/10 transition cursor-pointer";

interface Health {
  models: { model: string; available: boolean }[];
  voice?: { available: boolean; note?: string };
  storage?: string;
}

export default function SettingsDialog(p: Props) {
  const [health, setHealth] = useState<Health | null>(null);
  const [memories, setMemories] = useState<{ id: string; text: string; kind: string; createdAt: string }[] | null>(null);
  const [obs, setObs] = useState<Record<string, unknown> | null | "forbidden">(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (p.tab === "connectors" || p.tab === "developer") fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => undefined);
    if (p.tab === "personalization") fetch("/api/memory").then((r) => r.json()).then((d) => setMemories(d.memories || [])).catch(() => setMemories([]));
    if (p.tab === "developer") {
      fetch("/api/admin/observability").then((r) => (r.ok ? r.json() : "forbidden")).then(setObs).catch(() => setObs("forbidden"));
    }
  }, [p.tab]);

  const deleteMemory = async (id?: string) => {
    await fetch(`/api/memory${id ? `?id=${encodeURIComponent(id)}` : ""}`, { method: "DELETE" });
    setMemories((m) => (id ? (m || []).filter((x) => x.id !== id) : []));
  };

  const status = (key: string) => {
    if (p.plugins[key] === false) return "Off";
    if (!health) return "";
    if (key === "neuralVoice" && health.voice && !health.voice.available) return "Using browser voice";
    return "Connected";
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6" onClick={p.onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[min(640px,90dvh)] rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl flex flex-col md:flex-row overflow-hidden animate-fade-up"
      >
        <nav className="md:w-52 shrink-0 border-b md:border-b-0 md:border-r border-zinc-800 p-2 flex md:flex-col gap-0.5 overflow-x-auto">
          <div className="hidden md:flex items-center justify-between px-2 pt-1 pb-3">
            <button type="button" onClick={p.onClose} className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer" aria-label="Close settings">
              <X className="w-4 h-4" />
            </button>
          </div>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => p.onTab(t.id)}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm whitespace-nowrap transition cursor-pointer ${p.tab === t.id ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"}`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        <section className="flex-1 min-w-0 overflow-y-auto px-6 py-5">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
            <h2 className="text-lg font-medium text-white">{TABS.find((t) => t.id === p.tab)?.label}</h2>
            <button type="button" onClick={p.onClose} className="md:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer" aria-label="Close settings">
              <X className="w-4 h-4" />
            </button>
          </div>

          {p.tab === "general" && (
            <div>
              <AppearanceRow />
              <div className="py-4 border-b border-zinc-800">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm text-zinc-100">Reader voice</div>
                    <div className="mt-0.5 text-xs text-zinc-500 leading-relaxed">Who reads your answers aloud. Press the speaker under any answer to listen.</div>
                  </div>
                  <button
                    type="button"
                    onClick={p.onPreviewVoice}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 text-xs text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
                  >
                    <AudioLines className="w-3.5 h-3.5" />
                    {p.previewing ? "Stop" : "Preview"}
                  </button>
                </div>
                <div role="radiogroup" aria-label="Reader voice" className="mt-3 grid grid-cols-2 gap-2">
                  {READER_VOICES.map((v) => {
                    const active = p.voiceName === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => p.onVoice(v.id)}
                        className={`text-left px-3 py-2.5 rounded-xl border transition cursor-pointer ${
                          active ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-800 hover:border-zinc-600 hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="text-sm text-zinc-100">{v.label}</div>
                        <div className="text-xs text-zinc-500">{v.desc}</div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex items-center justify-between gap-4">
                  <div className="text-sm text-zinc-100">Reading speed</div>
                  <div role="radiogroup" aria-label="Reading speed" className="inline-flex rounded-lg border border-zinc-800 p-0.5">
                    {READER_SPEEDS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        role="radio"
                        aria-checked={p.voiceRate === r}
                        onClick={() => p.onVoiceRate(r)}
                        className={`px-2.5 py-1 rounded-md text-xs tabular-nums transition cursor-pointer ${
                          p.voiceRate === r ? "bg-zinc-700 text-zinc-50" : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {r}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <Row title="Natural voice" desc="Use the human-sounding voice above. When off (or if it is unavailable), your browser's voice reads instead.">
                <Toggle on={p.plugins.neuralVoice !== false} onChange={(v) => p.onTogglePlugin("neuralVoice", v)} label="Natural voice" />
              </Row>
              <Row title="Guidance standards" desc="No promises of admission, placement or salary. Figures are indicative. Every report is reviewed by a human counsellor before it is final." />
            </div>
          )}

          {p.tab === "personalization" && (
            <div>
              <Row title="Memory" desc="Remember your goals, constraints and decisions across conversations. You can delete anything at any time.">
                <Toggle on={p.memoryEnabled} onChange={p.onToggleMemory} label="Memory" />
              </Row>
              <div className="py-4 border-b border-zinc-800">
                <div className="flex items-center justify-between">
                  <div className="text-sm text-zinc-100">Saved memories</div>
                  {memories && memories.length > 0 && (
                    <button type="button" onClick={() => void deleteMemory()} className="text-xs text-red-400 hover:underline cursor-pointer">
                      Delete all
                    </button>
                  )}
                </div>
                {memories === null ? (
                  <div className="mt-3 text-xs text-zinc-500"><Loader2 className="inline w-3 h-3 animate-spin mr-1" />Loading…</div>
                ) : memories.length === 0 ? (
                  <div className="mt-2 text-xs text-zinc-500">Nothing saved yet.</div>
                ) : (
                  <ul className="mt-3 rounded-xl border border-zinc-800 divide-y divide-zinc-800">
                    {memories.map((m) => (
                      <li key={m.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                        <span className="text-sm text-zinc-200">{m.text}</span>
                        <button type="button" onClick={() => void deleteMemory(m.id)} className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer" aria-label="Delete memory">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="py-4">
                <div className="text-sm text-zinc-100">Profile in this chat</div>
                {Object.keys(p.profile).length === 0 ? (
                  <div className="mt-2 text-xs text-zinc-500">Tell your counsellor about yourself in the chat and it will appear here.</div>
                ) : (
                  <dl className="mt-3 grid grid-cols-[140px_1fr] gap-y-2 text-sm">
                    {Object.entries(p.profile).map(([k, v]) => (
                      <React.Fragment key={k}>
                        <dt className="text-zinc-500">{k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}</dt>
                        <dd className="text-zinc-200 break-words">{Array.isArray(v) ? v.join(", ") : k === "learnerType" ? String(v).replace(/_/g, " ").toLowerCase() : String(v)}</dd>
                      </React.Fragment>
                    ))}
                  </dl>
                )}
              </div>
            </div>
          )}

          {p.tab === "connectors" && (
            <div>
              {CONNECTORS.map((c) => (
                <Row
                  key={c.key}
                  title={c.name}
                  desc={
                    <>
                      {c.desc}
                      <span className="block mt-0.5 text-zinc-600">{c.data}</span>
                      {status(c.key) && <span className={`block mt-1 ${status(c.key) === "Connected" ? "text-zinc-400" : "text-amber-400"}`}>{status(c.key)}</span>}
                    </>
                  }
                >
                  <div className="flex items-center gap-3">
                    <span className="hidden sm:flex w-8 h-8 rounded-lg bg-zinc-800 text-zinc-300 items-center justify-center">{c.icon}</span>
                    <Toggle on={p.plugins[c.key] !== false} onChange={(v) => p.onTogglePlugin(c.key, v)} label={c.name} />
                  </div>
                </Row>
              ))}
            </div>
          )}

          {p.tab === "data" && (
            <div>
              <Row title="Export conversations" desc={`Download all ${p.chatCount} chats, profiles and plans on this device as a JSON file.`}>
                <button type="button" className={btn} onClick={p.onExportChats}>Export</button>
              </Row>
              <Row title="Delete all chats" desc="Removes every conversation on this device (and in the cloud if you are signed in). This cannot be undone.">
                {confirmDelete ? (
                  <span className="flex gap-2">
                    <button type="button" className={btn} onClick={() => setConfirmDelete(false)}>Cancel</button>
                    <button type="button" className={dangerBtn} onClick={() => { p.onDeleteAllChats(); setConfirmDelete(false); }}>Delete</button>
                  </span>
                ) : (
                  <button type="button" className={dangerBtn} onClick={() => setConfirmDelete(true)}>Delete all</button>
                )}
              </Row>
              <Row title="Where your data lives" desc="Chats are stored in this browser. Signed-in users also sync them to our secure database. Reports you send for review are visible only to counsellors." />
            </div>
          )}

          {p.tab === "security" && (
            <div>
              <Row
                title={p.account ? p.account.name : "Not signed in"}
                desc={p.account ? `${p.account.email || p.account.provider} · ${p.account.role.toLowerCase()}` : "Sign in to keep your chats and memory across devices."}
              >
                {p.account ? (
                  <button type="button" className={btn} onClick={p.onSignOut}>Sign out</button>
                ) : (
                  <button type="button" className={btn} onClick={p.onSignIn}>Sign in</button>
                )}
              </Row>
              {p.account && p.account.provider !== "guest" && p.account.provider !== "counsellor-code" && (
                <DeleteAccount needsPassword={p.account.provider === "credentials"} onDeleted={p.onAccountDeleted} />
              )}
              <div className="py-4">
                <div className="text-sm text-zinc-100 mb-2">How your account is protected</div>
                <ul className="space-y-1.5 text-xs text-zinc-400 leading-relaxed">
                  <li>Signed, httpOnly session cookies; passwords hashed with scrypt.</li>
                  <li>Google sign-in verified on the server against Google&apos;s signing keys.</li>
                  <li>Repeated failed sign-ins lock the account for 15 minutes.</li>
                  <li>Cross-site request protection, strict content security policy and request size limits.</li>
                  <li>Uploaded files are checked against their real type; secrets are redacted from answers.</li>
                  <li>Your saved data is private to you; the database blocks all public access.</li>
                </ul>
              </div>
            </div>
          )}

          {p.tab === "developer" && (
            <div>
              <Row title="AI models" desc={health ? health.models.map((m) => `${m.model}${m.available ? "" : " (cooling down)"}`).join(" · ") : "Checking…"} />
              <div className="py-4">
                <div className="text-sm text-zinc-100">Agent observability</div>
                {obs === null ? (
                  <div className="mt-2 text-xs text-zinc-500">Loading…</div>
                ) : obs === "forbidden" ? (
                  <div className="mt-2 text-xs text-zinc-500">Available to counsellors and admins.</div>
                ) : (
                  (() => {
                    const s = (obs as { summary: { runs: number; p50Ms: number; p95Ms: number; limitedModeRate: number; verifierFlagRate: number; tokens: { prompt: number; output: number } } }).summary;
                    return (
                      <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                        {[
                          ["Runs", String(s.runs)],
                          ["Median latency", `${(s.p50Ms / 1000).toFixed(1)}s`],
                          ["p95 latency", `${(s.p95Ms / 1000).toFixed(1)}s`],
                          ["Limited mode", `${Math.round(s.limitedModeRate * 100)}%`],
                          ["Verifier flags", `${Math.round(s.verifierFlagRate * 100)}%`],
                          ["Tokens", `${((s.tokens.prompt + s.tokens.output) / 1000).toFixed(1)}k`],
                        ].map(([k, v]) => (
                          <div key={k} className="rounded-xl border border-zinc-800 px-3 py-2">
                            <div className="text-xs text-zinc-500">{k}</div>
                            <div className="text-zinc-100 tabular-nums">{v}</div>
                          </div>
                        ))}
                      </div>
                    );
                  })()
                )}
              </div>
              {obs && obs !== "forbidden" && (() => {
                const e = (obs as { errors?: { last24h: number; groups: { fingerprint: string; message: string; source: string; path?: string; count: number; lastSeen: string }[] } }).errors;
                if (!e) return null;
                return (
                  <div className="py-4 border-t border-zinc-800" data-testid="error-tracking">
                    <div className="flex items-center justify-between">
                      <div className="text-sm text-zinc-100">Error tracking</div>
                      <div className="text-xs text-zinc-500 tabular-nums">{e.last24h} in the last 24 h</div>
                    </div>
                    {e.groups.length === 0 ? (
                      <div className="mt-2 text-xs text-zinc-500">No errors recorded. 🎉</div>
                    ) : (
                      <ul className="mt-3 space-y-2">
                        {e.groups.map((g) => (
                          <li key={g.fingerprint} className="rounded-xl border border-zinc-800 px-3 py-2">
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-xs text-zinc-200 break-words min-w-0">{g.message}</div>
                              <span className="shrink-0 rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300 tabular-nums">×{g.count}</span>
                            </div>
                            <div className="mt-1 text-[11px] text-zinc-500">
                              {g.source} · {g.path || "unknown page"} · last {new Date(g.lastSeen).toLocaleString()}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}


/** Settings → Security → Delete account: re-enter the password (email accounts), type DELETE, confirm. */
function DeleteAccount({ needsPassword, onDeleted }: { needsPassword: boolean; onDeleted: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toUpperCase() === "DELETE" && (!needsPassword || password.length > 0);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", confirm: typed, password: needsPassword ? password : undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 200 || res.status === 207) return onDeleted(data.message || "Your account was deleted.");
      setError(data.message || "Couldn't delete the account.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const field = "w-full rounded-lg border border-zinc-700 bg-black px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500";
  return (
    <div className="py-4 border-b border-zinc-800" data-testid="delete-account">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm text-zinc-100">Delete account</div>
          <div className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
            Permanently deletes your account, chats, assessment results, plans, reports, memory and follow-ups. This cannot be undone.
          </div>
        </div>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} className="shrink-0 px-3 py-1.5 rounded-full border border-red-900/70 text-red-400 text-xs hover:bg-red-950/40 transition cursor-pointer">
            Delete account
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 rounded-xl border border-red-900/60 bg-red-950/20 p-3 space-y-2.5">
          {needsPassword && (
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" aria-label="Your password" autoComplete="current-password" className={field} />
          )}
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type DELETE to confirm" aria-label="Type DELETE to confirm" className={field} />
          {error && <div className="text-xs text-red-300" role="alert">{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setOpen(false); setPassword(""); setTyped(""); setError(null); }} className="px-3 py-1.5 rounded-full text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer">
              Cancel
            </button>
            <button type="button" disabled={!ready || busy} onClick={() => void submit()} className="px-3 py-1.5 rounded-full bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">
              {busy ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
