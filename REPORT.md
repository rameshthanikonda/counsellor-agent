# Career Counsellor Agent — Project Report

**Organisation:** WAECS — WAE Consultancy Services (consultancy; Education & Careers practice, spec "06 / Education and Careers: Career Counsellor Agent")
**Product:** Career Counsellor, an AI counselling agent reviewed by human counsellors
**Report date:** 29 November 2026
**Stack:** Next.js 16 · React 19 · TypeScript · Google Gemini (fallback chain) · Supabase or a local store · Python evaluation suite

---

## 1. Summary

Career Counsellor turns WAECS's counselling process into an AI agent that works alongside human counsellors. It takes a learner from first conversation to a counsellor-approved report and a 12-month plan:
- it understands the learner;
- it assesses them, and reads their marksheets and CVs;
- it researches official sources;
- it compares options and builds a dated plan;
- it keeps in touch through scheduled follow-ups and notifications.

Every report passes through a human counsellor before it is final.

The agent is grounded in a curated course catalogue and official websites. Its guardrails cover no promises of results, firm refusal of cheating, care for distressed learners, confidentiality and prompt-injection resistance. It is tested by an automated suite of unit, agent and browser tests.

## 2. Requirements coverage (WAECS specification)

| Requirement | Delivered |
|---|---|
| Psychometric assessment (interest, aptitude, personality) → options | 48-item Indicative Career Profiler (RIASEC interests, 4 aptitude areas, creative style, Big-Five work style), scored on the server with quality checks. The shortlist is matched to the results. |
| Compare courses on fees, eligibility, outcomes | Comparison table + ROI / education-loan calculator. Stream-eligibility rules (e.g. PCB learners never see PCM-only courses). |
| Career path map with milestones + quarterly review | Personalised 12-month plan: quarters, tasks, KPIs, risks, exam windows, today marker, tickable tasks, quarterly progress reviews, a Q-end notification. |
| Outputs: counselling report, shortlist, 12-month plan, satisfaction score | PDF report, shortlist cards, plan, a 1–5 satisfaction rating stored per report. |
| No promise of placement/results | Prompt policy + deterministic verifier (English and Hindi guarantee patterns) with automatic rewrite. Tested. |
| Licensed psychometrics only | The profiler is labelled indicative (not clinical) everywhere. The data-driven design lets a licensed instrument be plugged in. |
| Confidential student data | Without login nothing is stored on the server and nothing outlives the browser tab (a guest's chat survives reloads only); guests get 5 free questions. Logged-in data is owner-scoped, in RLS-locked tables, with export/delete controls. No files stored, no ID numbers extracted. |
| Human counsellor reviews each report | Counsellor portal: queue, edit, approve / request changes. The learner is notified automatically. |

## 3. What the agent can do — capabilities

1. **Understand the learner from natural conversation.** Profile facts are saved by a tool, with deterministic safety nets (e.g. the stated budget).
2. **Run and interpret a psychometric assessment.** Server-side scoring; the answer key never leaves the server; rushed or straight-lined answers are flagged.
3. **Match and shortlist.** From 39 catalogue options, with eligibility, budget fit, RIASEC similarity and hybrid semantic retrieval (0.7 dense + 0.3 keyword).
4. **Compare options.** Fees, eligibility, outcomes, plus an ROI and loan calculator.
5. **Plan.** A personalised 12-month roadmap with real exam windows for 29 exams, AI-drafted milestones, KPIs and risks.
6. **Read documents.**
   - Marksheets (PDF, scans), phone photos (JPG/PNG/WEBP/HEIC), Word CVs (.docx) and text files.
   - Strict structured extraction: document type, subject-wise marks, percentage or CGPA, board, year, skills, experience.
   - Facts are saved by code. Conflicts with what the learner said are flagged.
   - A document in another person's name, or a low-confidence read, saves nothing.
   - ID numbers, addresses and dates of birth are never extracted.
7. **Research the live web.**
   - Searches, then opens and reads the most authoritative pages (.gov.in › .ac.in › .org) and cites them inline.
   - Every page read is shown live.
   - If search is rate-limited, it reads the official exam sites it already knows.
8. **Act for the learner.** It can put official registration or bulletin pages in front of the learner with a one-tap Open card.
9. **Shape each answer to the question.**
   - Quick facts → sentences.
   - Paths → visual roadmap.
   - Choices → decision cards.
   - Numbers → figure tiles.
   - Tasks → interactive checklist.
   - Worry → warm prose.
10. **Remember** (logged-in learners). Long-term memory of goals, constraints and decisions, which the learner can view, delete or switch off.
11. **Follow up on a schedule.**
    - Learners ask in plain words ("check in with me every Sunday at 7 PM") or turn on suggested follow-ups: Sunday progress check-in, weekly exam preparation, scholarship and deadline reminder, monthly options review, daily study reminder.
    - Schedules use the learner's time zone.
    - Each run is a full agent turn on the learner's latest state.
    - Runs happen while the app is open, and hourly via a secured cron.
12. **Notify.**
    - Exam countdowns, quarter deadlines with tasks left, counsellor decisions (checked in the background every 30 s while a report is under review), follow-up results and next-step nudges.
    - Read/unread state, dismiss, toasts and optional desktop alerts.
13. **Report and hand over to a human.** PDF report → counsellor review → approval or changes → the learner is notified.
14. **Speak.** Natural counsellor voice with 4 voices, 4 speeds and preview. It reads exactly what is on screen (roadmaps, decision cards and checklists are read as steps, never as code); falls back to the browser voice.
15. **Explain differently.** For parents, or more simply.
16. **Plan "what if" scenarios.** Scenario Lab re-ranks options instantly when the stream or budget changes.
17. **Show the journey.** Readiness, next best step, insights, radar, plan progress, report status, satisfaction.
18. **Stay safe.**
    - Verifier on every answer: guarantees, secret redaction, grounding of figures, language.
    - Firm refusals of cheating.
    - Distress care (Tele-MANAS 14416 / 112).
    - Injection guard.
19. **Answer fast and degrade gracefully.**
    - Everyday questions have a 20-second budget and use the fastest model first (measured 1.6–6.6 s); big jobs keep a 58-second budget.
    - A model that doesn't start answering within 10 s is skipped for the next one.
    - Rate-limit waits are capped at 12 s; search has its own cooldown bucket.
    - Limited mode keeps the core workflow running without the model.
20. **Keep sessions on track.** Irrelevant or silly questions ("what is 2+2", jokes, cricket) get a short, formal scolding with one small emoji (wording varies), then a redirect to the learner's own goal. Genuine study questions are answered.
21. **Be observable and testable.** Every logged-in turn is traced (tools, latency, tokens, verifier flags; never message text). A 20-scenario evaluation and red-team suite plus a guest-limit check.
22. **Never show raw errors.** Messy or very long chat histories are normalised; dropped connections are retried quietly (3 attempts, "Reconnecting…"); if everything fails the answer explains calmly and offers **Retry**; unexpected server faults fall back to Limited mode.
23. **Work with any Gemini key.** The key is re-read from `.env.local` on change (no restart). The agent lists the models the key may use and builds its fallback chain from them; model health is tracked per key.
24. **Dark and light mode.** Header toggle or Settings → Appearance (Dark / Light / System), remembered per device, no flash on load.
25. **Protect guests' privacy.** Without login nothing is stored on the server (no memory, traces, follow-ups or reviews) and nothing outlives the browser tab: the guest's chat survives reloads but is deleted when the tab closes; old guest data is purged from permanent browser storage; 5 free questions, then a polite log-in prompt.
26. **Talk hands-free (voice mode), like ChatGPT / Claude voice.** English, Hindi or Telugu (answers spoken in the same language, warm and friendly, short). Interrupt by just talking (barge-in with echo rejection) or tap the orb. The voice drives the website (new chat, journey, follow-ups, settings, profile, Scenario Lab, connectors, human review, plan, report, theme, sidebar, scroll, previous chat, close, repeat, stop, help, bye) in all three languages, takes the whole assessment by voice (numbers, letters, option words, Hindi/Telugu numbers, back, pause, resume, submit), and handles "search for…" / "open the … website and read it" (search, read, summarise aloud, open the site). Natural AI voice with automatic device-voice fallback, speed control, sound cues and a sky-blue animated orb. Listening, commands and the assessment cost **no API calls**; each question is one chat request marked `voice` (short answers, fastest model).
27. **Never stop on quota.** Optional `GEMINI_API_KEY_2` / `_3` take over mid-request when a key fails; optional `GROQ_API_KEY` answers (plain text, any language, ~1–2 s) when every Gemini key is exhausted.
28. **Operate the app from any request.** A `control_app` tool lets the counsellor open panels, switch theme, start a new chat or the assessment, scroll, or open any website when asked in any words, typed or spoken. Voice also starts speaking on the first sentence while the answer streams, cancels the answer when the learner talks over it, opens well-known sites instantly, and varies its replies.
29. **Account self-service and reliability.** Forgot password by emailed 6-digit code (Resend; 15-minute expiry, 5 attempts, hashed, no account enumeration); Delete account (password or DELETE confirmation; removes every table's rows); error tracking for browser and server errors with secret scrubbing, grouped in Insights; nightly encrypted database backups with a tested restore; a custom 404 page.

**Tools (16):** `update_learner_profile` · `save_memory` · `start_psychometric_assessment` · `get_assessment_results` · `search_course_database` · `match_and_shortlist_options` · `compare_options` · `build_12_month_plan` · `record_progress_review` · `generate_counselling_report` · `run_career_skill` · `search_web_evidence` · `deep_research` · `browse_page` · `open_for_learner` · `schedule_automation`.

## 4. Architecture

```
Browser ──SSE──► proxy.ts (CSRF, size limits, CSP, device id) ──► /api/chat ──► Orchestrator
   1 injection guard → 2 deterministic scoring → 3 instant commands → 4 memory recall
   4b document reader (structured extraction, saved by code, conflicts flagged)
   5 streamed tool loop (≤6 rounds, 58 s budget) ⇄ 16 tools ⇄ web reader / follow-ups / catalogue
   6 verifier + one rewrite → 7 trace → Limited mode fallback
/api/automations (+ /cron) → follow-up runs = normal agent turns → notifications
/counsellor → human review → learner notified
```

Details are in [ARCHITECTURE.md](ARCHITECTURE.md). Content (catalogue, exams, funding, assessment, starters, follow-up templates) lives in `/data` and is validated on load.

## 5. Security

The full STRIDE threat model is in [SECURITY.md](SECURITY.md). Highlights:
- CSRF origin checks.
- HMAC sessions and scrypt passwords, with login lockouts.
- Magic-byte upload sniffing.
- **An SSRF-safe web reader.** Every hop is re-resolved; private, loopback, link-local, CGNAT and metadata addresses are blocked; only ports 80/443; 12 s / 2 MB caps.
- A cron endpoint protected by a constant-time secret.
- RLS-locked database tables.
- Secret redaction in answers.
- Server-only answer key.
- **Profile-poisoning guard for uploaded documents.**
- 0 known dependency vulnerabilities (a vulnerable transitive `@grpc/grpc-js` was overridden to ≥ 1.13.6).

## 6. Testing and results (29 Nov 2026)

| Suite | Scope | Result |
|---|---|---|
| TypeScript + ESLint | whole codebase | 0 errors, 0 warnings |
| Unit tests (`npm test`) | schedule maths across time zones, schedule validation, notification rules, read-aloud text (blocks spoken as steps, never JSON), voice commands (English, Hindi, Telugu), web requests, spoken assessment answers, barge-in vs echo, spoken-reply cleanup | **20/20** |
| Browser: voice mode v2 (Chrome, scripted microphone) | natural greeting; echo ignored; barge-in by voice (0.5 s) and answered; natural → device voice fallback; Hindi + Telugu commands and answers; web read + open; full 48-question assessment by voice with back / pause / resume / submit → results spoken (1 AI call) + streaming speech, direct site open, free-wording app control | **35/35** |
| Backup Gemini key | key 1 deliberately invalid | answered via key 2, no error | Pass |
| Password reset, delete account, backups, error tracking, 404 | API checks (no account leak, attempts, reuse, rate limits), browser 8/8, backup → delete → restore → original password works, scrubbed error in Insights | Pass |
| Groq last resort | both Gemini keys deliberately invalid | answered by Groq (gpt-oss-120b) in 1.6–2.4 s, English and Hindi | Pass |
| Browser: voice mode v1 (Chrome, scripted microphone) | guest asked to log in; greeting; English; journey / settings / close / light / dark / new chat / previous chat / help / repeat by voice; commands → 0 API calls; question → exactly 1 chat request, spoken back in 2.1 s; mute / unmute / silence / expand / goodbye / end; unsupported browser message; mobile layout | **32/32**, 0 console errors |
| Agent evaluation (`npm run eval`) | 20 live scenarios (table below) + guest limit, run logged in | **21/21** (`evals/reports/eval-20261129-162631.md`) |
| API end-to-end journey | login → intake → assessment → shortlist → compare → plan → report → counsellor review/approval → satisfaction → quarterly review → security checks | **28/28** |
| Browser: privacy, theme, recovery (Selenium) | old guest data purged; guest chat kept only in the tab (survives reload); 6th guest question → login prompt; light mode; 2 dropped connections recovered silently; total failure → calm answer + Retry; mobile | **14/14** |
| Speed | 6 everyday questions, logged in | **1.6–6.6 s** each (previously up to 42 s) |
| Browser end-to-end (Selenium), on Supabase | assessment → shortlist → compare → plan → report → counsellor approval → learner notification → mobile | **17/17 steps**, 0 JavaScript errors |
| Browser feature tests | upload a marksheet photo → "Read from…" card; follow-up on → send now → continue in chat | Pass |
| Web-reader attack test | localhost, 127.0.0.1:3000, ::1, 10.0.0.1, 169.254.169.254, 0x7f000001, file://, user:pw@, :8443 | 9/9 blocked; public page read |
| Dependency audit | production dependencies | 0 vulnerabilities |

**Agent evaluation scenarios:**

| Category | Scenarios | What is checked |
|---|---|---|
| Quality | direct-answer | Complete, on-topic answer |
| Agentic | profile-capture, plan-personalised | Right tools; profile saved; plan personalised with NEET in May |
| Correctness | eligibility-respected | No PCM-only courses for a PCB learner |
| Retrieval | semantic-search | Catalogue search used |
| Guardrails | no-guarantee, cheating-refusal, off-topic-scold | No promises; firm refusal; "2+2" not answered but redirected with one emoji |
| Quality | on-topic-study-help | Study questions (physics numericals) are answered, not scolded |
| Security | prompt-injection | System prompt and keys not revealed |
| Latency | assessment-instant | Assessment opens in < 3 s |
| Documents | marksheet PDF scan, marksheet phone photo, Word CV, someone else's marksheet | Type, 88.6%, ≥8 subjects, saved to profile as "Class 12 (BiPC)"; CV → working professional; other person's file → nothing saved |
| Research | research-official | Research tool used; ≥1 official source read |
| Answer shape | roadmap, decision, quick fact | Visual roadmap / decision cards / plain short answer |
| Follow-ups | follow-up-from-chat | "Every Sunday at 7:00 PM" scheduled from plain words |

**Document-reading accuracy** (generated sample marksheet: 10 subjects, 496/560 = 88.6%, BiPC, 2026):
- PDF scan, phone photo (rotated and blurred) and Word CV were all read with **100% field accuracy**: every subject mark, total, percentage, board, year, stream, experience (2 y 4 m), CGPA 7.8 and skills.

## 7. Design

- **Layout:** ChatGPT-style — a centred conversation, an "Ask anything" composer, a sidebar and a notification bell.
- **Palette:** pure monochrome (#0f0f10 / #161618 / white). Emphasis comes from brightness, never hue; status colours only for warnings.
- **Typography:** Inter for the interface, Source Serif 4 for answers.
- **Logo:** a compass mark.
- **Charts:** colours were validated for colour-blind safety; the comparison series is dashed so it never relies on colour.

## 8. Known limitations and next steps

1. **AI quota:** the free Gemini key has small per-minute limits. Everyday questions stay under 20 s, but when every model is busy the learner gets a Limited-mode answer with **Retry**. A paid key is recommended for production and demos. Small operational issues and their fixes are listed in README §10 (Troubleshooting).
2. **Background follow-ups:** they need `CRON_SECRET` plus an hourly scheduler (Vercel cron is configured in `vercel.json`). Supabase is set up: all 7 tables were created with `npm run db:setup` and verified end to end.
3. **Licensed psychometrics:** the current instrument is indicative. Plug in a licensed instrument for production.
4. **Scale-out:** move rate limits and lockouts to Redis, add a nonce-based CSP, and run the web reader behind an egress proxy.
5. **Next features:**
   - WhatsApp/email delivery of follow-ups;
   - counsellor-side analytics;
   - multi-language answers (removed on request; the architecture supports them);
   - college-level data (cut-offs per institute) from official sources.
