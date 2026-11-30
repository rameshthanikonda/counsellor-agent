# Career Counsellor Agent: Project Report

**Updated:** 1 December 2026
**Scope:** the WAECS "06 / Education and Careers: Career Counsellor Agent" specification.

For setup, usage and the demo script, see **README.md**. For security findings, see **SECURITY_AND_AUDIT_REPORT.md**.

## 1. Summary

The agent guides school students (UG course choice), graduates (PG study or a first job) and working professionals (career path) through the specified workflow:

1. intake;
2. a 48-item psychometric assessment;
3. interpretation;
4. comparison on fees, eligibility and outcomes;
5. a 12-month plan with quarterly reviews;
6. a counselling report that a **human counsellor approves** before it is final.

## 2. Stack

| Layer | Technology |
|---|---|
| App | Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4 |
| AI | Google Gemini via `@google/genai`: function calling, multimodal input, Google Search grounding, and a model fallback chain |
| Data | Local JSON file store (default) or Supabase Postgres (`cc_*` tables, RLS locked) |
| Auth | Email + password (scrypt), Google via Firebase (server-verified ID tokens), counsellor access code |
| Documents | jsPDF + autotable (draft and approved reports), canvas PNG export (roadmap, career card) |
| Integrations | MCP-style JSON-RPC tool endpoint (`/api/mcp`) |

## 3. Architecture

| Area | Files |
|---|---|
| Agent orchestration | `src/app/api/chat/route.ts` |
| Prompt, tools, limited mode | `src/lib/agent/prompt.ts`, `tools.ts`, `offline.ts` |
| Model access | `src/lib/llm.ts` (fallback models, cooldowns, timeouts) |
| Assessment | `src/lib/assessment-items.ts` (client-safe items), `assessment-scoring.ts` (server scoring and answer key) |
| Matching and planning | `src/lib/matching-engine.ts` |
| Course catalogue | `src/lib/knowledge-base.ts`, `knowledge-base-extended.ts` (39 options) |
| Career skills | `src/lib/skills.ts` (scholarships and loans, skill gap, exam calendar) |
| Human checkpoint | `src/app/api/reviews/route.ts`, `src/app/counsellor/page.tsx`, `src/components/ReportPreviewCard.tsx` |
| KPI | `src/app/api/feedback/route.ts` (learner satisfaction) |
| Persistence | `src/lib/store.ts` (file or Supabase), `supabase/schema.sql` |
| UI cards | `PsychometricCard`, `AssessmentResultCard`, `OptionsTable`, `RoadmapFlowchart`, `ReportPreviewCard`, `CareerVisualCard`, `JourneyPanel` |

## 4. Outputs and KPIs

| Spec item | How it is produced |
|---|---|
| Counselling report | PDF, labelled draft or approved, with profile, assessment, shortlist, plan, guardrails and reviewer notes |
| Shortlisted courses or roles | Ranked list with fit %, eligibility and budget status |
| 12-month action plan | Four dated quarters with tasks, KPIs and status, plus quarterly review records |
| Learner satisfaction score | 1–5 rating per session; the average is shown in the counsellor portal |

## 5. Live voice agent (Nova)

Nova is a real-time, speech-to-speech assistant inside the app. Logged-in users open it with **Voice**. It answers anything, can be interrupted, remembers past conversations, and can operate the app, the web and (with permission) the user's computer. Everything runs on free tiers; every quota-limited piece has an automatic fallback.

### 5.1 Pipeline

```
microphone ─► AudioWorklet (16 kHz PCM, 32 ms frames) ─► Silero VAD (in the browser) ─► turn manager
                                                                                          │
     ┌──────────────── single-use token (server, /api/live/session) ──────────────────┐   │ audio
     ▼                                                                                 │   ▼
Gemini Live native-audio model  ◄──── WebSocket (browser ↔ Google, API key never in the browser)
     │  hears, thinks, calls tools, speaks (24 kHz PCM) + transcripts
     ▼
Player (gap-free, flushable) ─► speakers;   AnalyserNode ─► lip-sync visemes ─► 3D presenter
```

| Part | Implementation | Files |
|---|---|---|
| Capture | `getUserMedia` with echo cancellation, noise suppression, auto gain; AudioWorklet resamples to 16 kHz PCM16 | `public/live/pcm-capture.js`, `src/lib/live/audio.ts` |
| Voice activity | Silero VAD v5 on ONNX Runtime Web (WASM), scoring every 32 ms frame; loudness fallback until it loads | `src/lib/live/silero.ts` |
| Conversation engine | One `LiveConversation` per call: state machine, turn manager, barge-in, reconnects, tools, language filter | `src/lib/live/session.ts` |
| Token server | Mints a single-use Gemini Live token that locks model, persona, tools, voice and transcription language | `src/lib/server/live.ts`, `src/app/api/live/session/route.ts` |
| Tools | App tools (server), app actions (browser), desktop tools (local server or helper), think-harder (server) | `src/app/api/live/tool`, `src/app/api/live/desktop`, `src/lib/server/desktop-core.ts` |
| Presenter | Rocketbox human (MIT), bone-driven lip-sync, blinks, gaze, expressions; procedural 3D fallback | `src/components/live/RealAvatar.tsx`, `Avatar3D.tsx`, `src/lib/live/lipsync.ts` |
| UI | Minimal screen: presenter, caption, mute and × buttons; transcript/settings panels; minimised card | `src/components/live/LiveAgent.tsx` |

**States:** idle → connecting → listening ⇄ (user speaking) → processing → speaking → interrupted → reconnecting → ended / error.

### 5.2 Listening and turn-taking

1. **What counts as speech.** A frame is voiced when Silero's speech probability is high enough *and* it is audible above the adaptive noise floor (lenient for soft voices). Keyboard clicks, breathing, fans and music score near zero. Speech starts after ~0.1 s of voiced frames and ends after ~0.4 s without.
2. **Nothing is lost at the start.** The last ~0.8 s before speech is detected is kept and sent first.
3. **The browser decides when a turn ends.** The wait depends on what was said (live transcript): ~0.45 s after a finished sentence, ~0.65–0.9 s otherwise, and up to **1.5 s if it trails off** ("what is the…", "and", "um", a comma). During that wait no audio is sent, so the server can't end the turn on a thinking pause; if the person carries on, the server just hears continuous speech.
4. **Fast reply.** When the turn ends, the browser sends ~0.6 s of silence at once, so Gemini's detector closes the turn immediately. Measured ~1.1 s (speech end → first audio) vs ~1.9 s with plain server detection, and faster than manual activity signals on this model.

### 5.3 Interruptions (barge-in)

- While Nova speaks, any speech **ducks** its voice at once. The person's audio is **held**; only if it lasts **> 0.6 s** does it count as an interruption. "Mm-hmm", "okay", a cough never reach the model.
- On a real interruption: playback stops instantly, the rest of the old reply still streaming from the server is **dropped**, the held audio (with its first syllable) is sent, and the transcript of Nova's line is **trimmed to what was actually played**.
- An **Interrupt** action (tap the presenter) does the same without speaking.

### 5.4 Languages

- Three separate modes: **English** (default), **हिन्दी**, **తెలుగు**. The token sets the transcription language, and the persona speaks only that language (no mixing).
- **Strict filter:** a user line mostly in another script is ignored (not shown, not answered). The start of each reply is held (≤ 1.5 s) until the person's words are known to be in the mode's language, so a reply to other-language speech is never heard.
- Speech recognition sometimes writes Telugu in Devanagari or Kannada letters; in Telugu mode those are mapped to Telugu (the scripts sit at parallel Unicode positions).

### 5.5 Thinking, tools and actions

| Capability | How |
|---|---|
| Any question | Gemini Live answers directly; Google Search grounding for anything recent ("latest", "current", last two years) |
| Think harder | `think_deeply` tool for maths, logic, code, plans, comparisons, analysis: a stronger Gemini text model (thinking budget 2048, every key × model) with **Groq Llama** as fallback. Nova speaks a short version; the **detailed written answer is posted into the chat** |
| App actions | `app_action` runs in the browser (instant): open pages and Settings tabs, close, theme, sidebar, new chat; wording understood loosely |
| Websites | `open_website` (new tab; one-tap Open button if the browser blocks pop-ups) |
| Computer | At localhost, or from the hosted site via the paired **Nova Desktop Helper**: open apps/folders/files, find files, close apps, write/read files and run code in `~/Nova-Workspace`; shell commands need a tap on **Allow** |
| Safety | Opening anything requires that the person asked for it in their last words; browsers and terminals are never closed (Nova runs in the browser) |

### 5.6 Memory

- **Within a conversation:** full context; reconnects use Gemini session-resumption handles, otherwise the transcript plus a rolling summary of older turns.
- **Across conversations:** when a conversation ends, the server writes a ≤ 45-word summary (topics, decisions, open threads) and up to 3 new lasting facts about the person into long-term memory (last 8 summaries kept, duplicates skipped). The next conversation starts with them and brings them up only when relevant. Respects the memory on/off setting.
- **Chat:** the conversation transcript is added to the chat when it ends (Groq Whisper's sharper transcript replaces the quick one when it is at least as complete).

### 5.7 Free tiers and fallbacks

| Piece | Primary | Fallback |
|---|---|---|
| Live voice | Gemini 3.1 Flash Live (fastest) | other Live models × every Gemini key; a model out of quota is remembered until the daily reset (browser + server) so new calls connect straight away |
| Live unavailable | — | automatic switch to the standard voice mode (browser speech recognition → chat model → Gemini TTS / device voice) |
| Chat / think-harder | Gemini text models × keys | Groq (Llama 3.3 70B …) |
| Transcript | Gemini Live transcription | Groq Whisper large-v3-turbo refines it; if Whisper is busy the original stays |

**Fast start:** the token is fetched while the voice screen is open (refreshed every 80 s); the microphone and the connection start in parallel. Measured: Start → connected 1.4–1.6 s.

### 5.8 Security

Single-use, short-lived tokens (the Gemini key never reaches the browser); the token locks model, persona and tools. Desktop control only on localhost (host check, same-origin, signed-in) or through the helper (127.0.0.1 only, origin allow-list, pairing code, Chrome local-network permission); writes confined to the workspace; shell commands need approval.

### 5.9 Verification

Automated browser tests play real recorded speech into Chrome's fake microphone:

| Suite | Result |
|---|---|
| Full lifecycle (greeting, questions, interruption, context, forced drop + reconnect, open a page by voice, lip-sync, blinks, goodbye, history) | 21/21 |
| Any-topic questions (maths, science, current events, cooking + follow-up, memory, goodbye) | 15/15 |
| Advanced voice (backchannels ignored, two interruptions, keyboard noise ignored, mid-sentence pause, Silero, response time) | 10/10 (response time varies with Gemini, 0.5–3.8 s) |
| Computer tasks (write + run code, ignore TV speech, open YouTube, close mid-sentence stops all audio) | 10/10 |
| Languages (English ignores Telugu; pure Hindi and Telugu answers) | pass |
| Memory across conversations | pass |

**Limits:** free-tier quotas (a paid Gemini key removes them); the presenter is a high-quality 3D human, not photoreal video; real microphones and rooms vary, so `Settings → Background noise` lets users tune sensitivity.

## 6. Open items for the client

1. **Licensed psychometric instruments.** Confirm which instruments may be used. The built-in profiler is indicative: its items were written for this app, plus public-domain IPIP items.
2. **Course data.** Confirm the source and update process for a maintained course and labour-market database.
3. **Gemini.** Get a production (paid) API key, and choose the hosting model (file store vs Supabase).
4. **Counsellors.** Decide on onboarding (access code vs named accounts via `COUNSELLOR_EMAILS`) and whether email or WhatsApp notifications are needed.
