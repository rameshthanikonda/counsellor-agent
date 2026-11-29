# Architecture

```
Browser (Next.js app, React 19)
  │  POST /api/chat  { messages, sessionState, language, stream:true }
  ▼
proxy.ts ── CSRF origin check · body-size limits · device cookie · CSP & security headers
  ▼
/api/chat ──► Orchestrator (src/lib/server/agent/orchestrator.ts)
                1. Injection guard        (security.ts)       → refuse + security log
                2. Deterministic scoring  (assessment.ts)     → no LLM needed
                3. Slash commands         (/assess instant)
                4. Memory recall          (store.ts, per owner)
                4b. Document reader       (documents.ts: strict JSON extraction per file,
                                           saved by code, conflicts flagged)
                5. Tool loop (≤6 rounds, 58 s budget, streamed)
                     Gemini ⇄ tools.ts (zod-validated registry)
                     ↳ browser.ts (search → read official pages, live sub-steps)
                     ↳ automations.ts (schedule / run Follow-ups tasks)
                6. Verifier (verifier.ts) → redact secrets, flag guarantees,
                   grounding, language script → one rewrite if needed
                7. Trace (tools, latency, tokens) → observability
                Fallback: Limited mode (offline.ts) when no model is available
  ▼
SSE events → step · delta · replace · final · error  (live "Worked for Xs" trace in the UI)
```

## Layers

| Layer | Files | Notes |
|---|---|---|
| Data | `data/*.json`, `server/repository.ts` | zod schemas, mtime cache/hot reload, versioned admin updates. |
| Knowledge | `server/knowledge.ts` | Hybrid retrieval: 0.7 dense (`gemini-embedding-001`, 768-d, cached) + 0.3 keyword. |
| Matching | `lib/matching-engine.ts` | Eligibility by stream, budget fit, RIASEC/aptitude fit; 12-month plan scaffolding with local-time exam dates. |
| Tools | `server/agent/tools.ts` | 16 tools: profile, memory, assessment, search, shortlist, compare, plan, progress review, report, career skills, web search, **browse_page**, **deep_research**, **open_for_learner**, **schedule_automation**. JSON Schema generated from zod. |
| Web reader | `server/browser.ts` | SSRF-safe fetch (public IPs only, re-checked on every redirect, ports 80/443, 12 s, 2 MB, HTML only), readable-text extraction, focus passages, authority ranking (.gov.in › .ac.in › .org). |
| Follow-ups | `server/automations.ts`, `lib/automation-schedule.ts`, `api/automations`, `api/automations/cron` | Time-zone-aware schedules; each run is a normal agent turn on the learner's latest state; results go to notifications; runs when the app is open and hourly via a secured cron. |
| Answer shapes | `components/RichAnswer.tsx` | Fenced JSON blocks (`roadmap`, `decision`, `stats`, `checklist`) rendered as visuals; the prompt picks the shape by intent. |
| Prompt | `server/agent/prompt.ts` | Built from live state, enabled connectors, catalogue version and memories. |
| Models | `server/llm.ts` | Fallback chain with cooldowns; streaming; reader voice (TTS) via REST. |
| Storage | `server/store.ts` | File store (dev) or Supabase with RLS-locked `cc_*` tables. Reviews, feedback, users, memories, traces, security events. |
| Auth | `server/auth.ts` | HMAC session cookies, scrypt, Firebase token verification, lockouts, owner resolution. |
| UI | `app/page.tsx`, `components/*` | ChatGPT-style layout, pure monochrome (#0f0f10 / #161618 / white); Inter for the interface, Source Serif 4 for answers. |
| Notifications | `lib/notifications.ts`, `components/NotificationCenter.tsx` | Derived from live session state (exam dates, quarter progress, report status, missing steps); background polling of the counsellor decision; toasts and optional desktop alerts. |

## Design choices

- **Deterministic where it matters.** Scoring, eligibility, budget fit and exam dates never depend on the model; the LLM explains and plans on top of verified data.
- **Human in the loop.** Reports are drafts until a counsellor approves them.
- **Graceful degradation.** Model fallback → Limited mode; the core workflow never stops.
- **Everything observable.** Each turn records tools, latency and token use; Settings → Insights shows them.
- **Resilient to free-tier limits.** Search-grounded calls have their own cooldown bucket, and short per-minute limits are waited out within the turn budget instead of degrading the answer.
