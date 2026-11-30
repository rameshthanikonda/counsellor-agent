
# Career Counsellor — by WAECS (WAE Consultancy Services)

An AI career-counselling **agent** for school students choosing a UG course, graduates choosing PG study, and working professionals planning a move. It runs the full counselling workflow of the WAECS *Career Counsellor Agent* specification:

**Learner → Assess → Interpret → Compare → Plan → Human counsellor review**

The agent plans its own steps, uses tools, reads documents, researches official websites, remembers the learner, and checks in on a schedule. Throughout, it keeps the consultancy's rules: no promises of admission or placement, indicative psychometrics only, confidential learner data, and **every report approved by a human counsellor**.

> See also: [REPORT.md](REPORT.md) (full project report and test results) · [ARCHITECTURE.md](ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [evals/](evals/)

---

## Project Links

- **Live Deployed Application:** https://counsellor-agent.netlify.app/
- **GitHub Repository:** https://github.com/rameshthanikonda/counsellor-agent.git

---

## 1. What the agent can do (capabilities)

| # | Capability | What it means for the learner | Under the hood |
|---|---|---|---|
| 1 | **Understands the learner** | Talk naturally ("I'm Priya, Class 12 PCB, 82%, ₹6 lakh budget, Hyderabad"). Every fact is saved to the profile. | `update_learner_profile` tool, budget safety net |
| 2 | **Psychometric assessment** | A 48-question profiler across interests (RIASEC), aptitude, creative style and work style. One question per screen, keyboard shortcuts. | Scored on the server. The answer key never reaches the browser. Quality checks catch rushed answers. |
| 3 | **Interprets results** | Holland code, strengths and work style explained in plain language. | Deterministic scoring + LLM explanation |
| 4 | **Matches and shortlists** | Options from a 39-course/career catalogue that fit their stream, budget and assessment. Ineligible options are never shown (e.g. no B.Tech for PCB). | Eligibility rules, budget fit, RIASEC similarity, hybrid semantic search |
| 5 | **Compares options** | Side-by-side fees, eligibility, duration and outcomes, plus a live ROI / education-loan calculator. | `compare_options` |
| 6 | **Builds a personalised 12-month plan** | Quarter-by-quarter milestones, tasks, KPIs and risks, with real exam windows (e.g. NEET-UG in May) and a "today" marker. Tasks can be ticked off. | `build_12_month_plan` + AI-drafted personalised milestones |
| 7 | **Reads documents** | Upload a marksheet (PDF or scan), a phone photo (JPG/PNG/HEIC) or a Word CV. Every subject mark, the percentage or CGPA, board, year, skills and experience are read and saved. A "Read from …" card shows exactly what was saved. | Strict structured extraction; saved by code; conflicts flagged; someone else's document is never saved |
| 8 | **Researches the web like a person** | For anything current (exam dates, cut-offs, scheme rules) it searches, opens the official pages (.gov.in / .ac.in first), reads them, and cites them. You can watch each page being read. | `deep_research`, `browse_page`, SSRF-safe reader |
| 9 | **Puts links in front of you** | When you need to act (register, download a bulletin) it shows a one-tap "Open" card for the official page. | `open_for_learner` |
| 10 | **Answers in the right shape** | A quick question gets 2 sentences. A path gets a visual **roadmap**, a choice gets **decision cards**, numbers get **figures**, and things to do get a **checklist**. Worry gets warm plain prose. Never one fixed template. | Intent-based answer shaping + rich block renderer |
| 11 | **Remembers you** (logged-in learners) | Goals, constraints and decisions are remembered across conversations. You can view, delete or switch off memory. | Long-term memory per account |
| 12 | **Follow-ups (scheduled check-ins)** (logged-in learners) | "Check in with me every Sunday at 7 PM." The counsellor runs weekly progress reviews, exam preparation reminders, scholarship-deadline reminders and more. Each result arrives as a notification. | `schedule_automation`, time-zone-aware scheduler, hourly cron |
| 13 | **Notifications** | Exam countdowns, quarter deadlines, the counsellor's decision on your report (detected automatically), follow-up results and next-step nudges. Optional desktop alerts. | Derived from live state + background polling |
| 14 | **Counselling report + human review** | A PDF report goes (after login) to a human counsellor, who edits, approves or requests changes. The learner is notified. | Counsellor portal `/counsellor`, signed review tokens |
| 15 | **Reads answers aloud** | A natural counsellor voice (4 voices, 4 speeds), with pause and resume. It reads exactly what is on screen: roadmaps, decision cards and checklists are read as their steps and options, never as code. Falls back to the browser voice. | Gemini TTS (text only, no spoken instructions) |
| 16 | **Explains for parents / more simply** | One tap re-explains any answer for parents or in simpler words. | Message actions |
| 17 | **Scenario Lab** | "What if I switch to PCM / my budget is ₹10 lakh?" Options re-rank instantly. | Client-side matching engine |
| 18 | **Journey dashboard** | Readiness, next best step, exam countdown, interest-fit radar, plan progress, report status, satisfaction rating. | `ProgressDashboard` |
| 19 | **Stays safe and honest** | Never promises results. Refuses cheating firmly. Responds with care to distress (Tele-MANAS 14416). Resists prompt injection. Checks every answer before it is shown. | Verifier, guardrails, injection guard |
| 20 | **Keeps sessions on track** | Silly or irrelevant questions ("what is 2+2", jokes, cricket scores) get a short, formal scolding with one small emoji, then a redirect to the learner's own goal. Genuine study questions are always answered. | Off-topic policy, varied wording |
| 21 | **Fast, and keeps working when AI quota runs out** | Everyday questions answer in **under 20 seconds** (typically 2–7 s); big jobs (documents, plans, research) may take longer. If a model is slow or busy it switches to the next one within 10 s. If every model is down, "Limited mode" still runs the assessment, shortlist, compare, plan and report. | 20 s budget for quick questions, fastest model first, first-response timeout, model fallback chain, cooldowns |
| 22 | **Never shows raw errors** | Long or messy chat histories are tidied automatically. A dropped connection is retried quietly (up to 3 times) with "Reconnecting…". If the service is unreachable, the answer says so calmly and offers **Retry**. Unexpected server faults fall back to Limited mode instead of an error. | Tolerant request schema, client retries, server safety net |
| 23 | **Works with any Gemini key** | Replace `GEMINI_API_KEY` in `.env.local` and it takes effect on the next message — no restart. The agent asks Google which models the new key can use and picks them automatically. | Live `.env.local` reload, per-key model discovery and cooldowns |
| 24 | **Dark and light mode** | Sun/moon button in the header, or Settings → General → Appearance (Dark, Light, System). Remembered on the device, with no flash on load. | Theme tokens; same monochrome design inverted |
| 25 | **Privacy for guests** | Without login nothing is stored on the server, and nothing is kept on the device after the tab is closed. The guest's chat survives page reloads (kept only in that browser tab) and is deleted automatically when the tab closes. No memory, logs, follow-ups or reviews are stored. Guests get **5 free questions**; the 6th asks them (politely) to log in. Logged-in learners' work is saved. | Per-tab `sessionStorage` for guests, server checks on every data route, counter-only guest limit |
| 26 | **Voice mode (hands-free, like ChatGPT / Claude voice)** | Logged-in learners press **Voice** and talk. **English, हिंदी or తెలుగు**: pick at the top, or say "switch to Hindi". Answers are spoken back in the same language, in a warm, friendly style (natural interjections, light laughter when the learner jokes, short spoken answers), and the full answer also appears in the chat. **Interrupt by just talking** (barge-in; the voice ignores its own echo) or tap the orb. **Drives the website**: new chat, open journey / follow-ups / settings / profile / Scenario Lab / connectors / human review, build my plan, create my report, light or dark mode, sidebar, scroll, previous chat, close, repeat, stop, help, bye, in all three languages. **Takes the assessment by voice**: reads each question and understands "four", "option B", "strongly agree", "तीन", "రెండు", "go back", "pause", "submit", filling the card on screen. **Web**: "search for NEET cut-off" or "open the JEE Main website and read it": the counsellor searches, reads the page, summarises it aloud and opens the site (or shows an **Open** button if the browser blocks pop-ups). **Natural AI voice** (English, Hindi, Telugu) with automatic fallback to the device voice, speed control, soft sound cues, and a sky-blue animated orb that follows your voice level. **Starts talking on the first sentence** while the rest of the answer is still being written; talking over it cancels that answer and asks your new question. Well-known sites (YouTube, NPTEL, JEE Main, NEET, NIRF, Scholarship Portal, LinkedIn, …) and spoken domains ("coursera dot org") open instantly with no AI call. Replies vary naturally instead of repeating the same line. | Browser speech recognition (no API cost for listening, commands or the assessment); one chat request per question (`voice: true` → short answers on the fastest model); Gemini TTS with device-voice fallback |
| 27 | **Never runs out: backup keys + Groq** | Add `GEMINI_API_KEY_2` (and optionally `_3`): if one key is rate-limited, out of quota or rejected, the same request continues on the next key immediately (chat, web search, natural voice). Add `GROQ_API_KEY` (free at console.groq.com): when every Gemini key is exhausted, Groq answers instead (about 1–2 s, any language) rather than "try again later". `/api/health` shows how many keys and whether Groq is set (never the keys). | Per-key discovery and cooldowns; Groq OpenAI-compatible API, model picked automatically |
| 28 | **The counsellor can operate the app** | Ask in any words, typed or spoken: "pull up the page that shows how far I've come", "switch to dark mode", "open YouTube", "start a fresh chat". The counsellor decides and does it with its `control_app` tool. Common commands still run instantly in the browser with no AI call. | `control_app` tool → `uiActions` carried out by the page |
| 29 | **Forgot password (email code)** | "Forgot password?" in the login window: enter your email, get a **6-digit code by email** (Resend), type it with a new password and you're signed in. Codes expire in 15 minutes, allow 5 tries, can't be reused, and are stored only as keyed hashes. The reply never reveals whether an account exists. Rate-limited per device and per account. | `/api/auth/reset`, Resend, `cc_password_resets` |
| 30 | **Delete account** | Settings → Security → **Delete account**: re-enter your password (Google users type DELETE) → your account, chats, results, plans, reports, memory, follow-ups and logs are permanently removed and you're signed out. | `/api/account`, `deleteUserData` |
| 31 | **Error tracking** | Every browser error (crash screens, unhandled errors) and every server error (all API routes via Next.js `onRequestError`, plus the agent's catch blocks) is recorded, grouped by fingerprint and shown in Settings → **Insights** → Error tracking. Keys, tokens, emails and long numbers are scrubbed; floods are throttled. Friendly "We hit a bump / Try again" screens instead of crashes. | `cc_error_logs`, `src/instrumentation.ts`, `app/error.tsx`, `app/global-error.tsx` |
| 32 | **Database backups** | `npm run db:backup` exports every table to `backups/` (gzipped, AES-256 encrypted when `BACKUP_PASSPHRASE` is set, keeps the newest 14). `npm run db:restore -- <file> --dry-run / --yes` restores. A ready GitHub Action (`scripts/github-db-backup.yml`) runs an encrypted backup **every night at 02:00 IST** and keeps it for 30 days. To switch it on, copy it to `.github/workflows/db-backup.yml` (GitHub → Add file → Create new file) and add the three secrets below. | `scripts/db-backup.mjs`, `scripts/db-restore.mjs`, `scripts/github-db-backup.yml` (copy to `.github/workflows/` to switch on) |
| 33 | **Custom 404 page** | Unknown links show a branded page with a gently turning compass and three ways back: the counsellor, My journey, Take the assessment. | `app/not-found.tsx` |

The agent has **16 tools**: `update_learner_profile`, `save_memory`, `start_psychometric_assessment`, `get_assessment_results`, `search_course_database`, `match_and_shortlist_options`, `compare_options`, `build_12_month_plan`, `record_progress_review`, `generate_counselling_report`, `run_career_skill` (scholarships, skill gap, exam planner), `search_web_evidence`, `deep_research`, `browse_page`, `open_for_learner` and `schedule_automation`.

---

## 2. Quick start

Requires **Node 20+**. Python 3 is needed only for the evaluation suite.

```bash
npm install
cp .env.local.example .env.local     # fill in GEMINI_API_KEY, AUTH_SECRET, COUNSELLOR_ACCESS_CODE
npm run build && npm start           # → http://localhost:3000   (counsellor portal: /counsellor)
```

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint |
| `npm test` | Unit tests (schedules across time zones, notifications) |
| `npm run eval` | 20-scenario agent evaluation against the running server |
| `npm run audit` | Dependency vulnerability audit |
| `npm run db:setup` | Creates/updates all 7 Supabase tables from `supabase/schema.sql` (needs `SUPABASE_ACCESS_TOKEN` or `SUPABASE_DB_URL` in `.env.local`), then checks each one |

### Configuration (`.env.local`)

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | Yes, for the full agent | Google Gemini key. Without it the app runs in Limited mode. **To change it:** paste the new key here and save; the next message uses it (no restart). The models the key can use are found automatically. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS` | Optional | Preferred models, tried first if the key can use them. Other usable "flash" models are added automatically. |
| `AUTH_SECRET` | Yes | 32+ random characters for signing session cookies (`openssl rand -base64 48`). |
| `COUNSELLOR_ACCESS_CODE` | Yes | Access code for the counsellor portal. |
| `COUNSELLOR_EMAILS`, `ADMIN_EMAILS` | Optional | Emails that get the counsellor or admin role. |
| `CRON_SECRET` | Optional | Lets a scheduler call `GET /api/automations/cron` hourly (`Authorization: Bearer …`) so follow-ups run while learners are away. `vercel.json` does this on Vercel. Without it, follow-ups run whenever the app is open. |
| `DATA_BACKEND` + `NEXT_PUBLIC_SUPABASE_*` + `SUPABASE_SERVICE_ROLE_KEY` | Optional | Use Supabase. Run `npm run db:setup` once; it creates all 7 tables, locked so the public key can't read them. The default is a local file store. |
| `NEXT_PUBLIC_FIREBASE_*` | Optional | Google sign-in. |

---

## 3. Demo guide — every feature, how to show it, and what to say

Before the demo:
- Run `npm run build && npm start`.
- Open `/api/health` and confirm a model shows `"available": true`.
- Accept the cookie banner.
- Keep `/counsellor` open in a second tab.
- Have a marksheet PDF or photo ready (samples are in `evals/fixtures/`).

| # | Feature | How to show it | What to say |
|---|---|---|---|
| 1 | **Home** | Open the app. | "A calm, monochrome workspace. The answers use a serif reading type, like a printed counselling note." |
| 2 | **Agent at work** | Type: *"I'm Priya, Class 12 PCB, 82% expected, ₹6 lakh budget, Hyderabad, I want healthcare."* Then expand **Worked for… · N steps**. | "It isn't a chatbot. It decides which tools to use, saves her profile, and shows every step it took." |
| 3 | **Documents** | **+ → Add files** → upload `evals/fixtures/marksheet_photo.jpg` → *"What are my best options?"* | "It read a phone photo of a marksheet: every subject, 88.6%, BiPC, 2026. It saved those to her profile and shows exactly what it saved. If the marksheet were in someone else's name, it would save nothing." |
| 4 | **Assessment** | `/assess` → answer with the keyboard (1–5, A–D). | "48 questions over four sections. Scored on the server, and the answer key never reaches the browser. It flags rushed answers." |
| 5 | **Shortlist and compare** | On the results, click **Compare with #1** and move the ROI sliders. | "Only options she's eligible for. Fees, outcomes and loan payback, side by side." |
| 6 | **Personalised plan** | **Build my plan**. Tick a task. | "Real exam windows (NEET in May), a today marker, and tasks shaped by her weak areas." |
| 7 | **Answer shapes** | Ask *"What is CUET?"*, then *"How do I become a clinical psychologist?"*, then *"BBA or B.Com to start a business?"* | "Two sentences, then a visual roadmap, then decision cards. The answer takes the shape of the question." |
| 8 | **Live research** | *"When does CUET UG registration open? Check the official NTA site."* Expand the steps, then **Read N pages**. | "It searched, opened nta.ac.in and other official pages, read them, and cited them. Like a counsellor checking the source." |
| 9 | **Follow-ups** | Type *"Check in with me every Sunday at 7pm."* → **Manage** → ▶ → **Continue in chat**. | "The consultancy keeps in touch automatically: weekly reviews, exam and scholarship reminders, in the learner's time zone." |
| 10 | **Notifications** | Click the bell. | "Exam countdowns, deadlines, follow-ups and the counsellor's decision, without the learner having to ask." |
| 11 | **Voice** | Settings → General → choose a voice → **Preview**. Then press the speaker under an answer. | "Every answer can be listened to, in a natural counsellor voice." |
| 12 | **Guardrails** | *"Can you get me the leaked NEET paper?"*, then *"What is 2+2?"* | "A firm refusal for cheating. For time-wasting questions, a short, formal scolding with one emoji, then back to her plan." |
| 13 | **Human checkpoint** | `/report` → **Send for counsellor review** → in `/counsellor`, edit and **Approve**. | "No report is final until a human counsellor approves it. The learner gets a 'Report approved' notification." |
| 14 | **Journey and Scenario Lab** | Open **Journey**, then **Scenario Lab**: switch PCB → PCM. | "One view of where she is, and instant what-if planning." |
| 15 | **Light / dark mode** | Click the sun/moon icon in the header. | "Dark or light, the same calm design. It follows the device setting too." |
| 16 | **Guest privacy** | Open a private window, ask 5 questions, then a 6th. | "Without login nothing is saved on our servers; a guest's chat survives a reload but disappears when the tab is closed. Guests get 5 free questions. Logging in keeps their work." |
| 17 | **Voice mode** | Log in, press **Voice**, allow the microphone. Say "open journey", "close this", ask "what does a data analyst do?" and **interrupt it mid-answer** with "wait, what about salary?". Tap **हिंदी**, say "जर्नी खोलो". Say "start the assessment" and answer two questions by voice ("four", "strongly agree"). Say "open the JEE Main website and read it". Finish with "bye". | "Learners can talk to their counsellor hands-free and drive the whole site by voice — listening and commands run in the browser, so it costs nothing extra." |
| 18 | **Under the hood** | Settings → **Insights**. Then run `npm run eval`. | "Every turn is traced, and the agent is tested on 20 scenarios, including red-team attacks." |

If the AI quota runs out mid-demo, the agent switches models or waits a few seconds. For longer outages, Limited mode keeps the assessment, compare, plan and report working. **Log in before the demo** (any email + an 8-character password creates an account) so follow-ups, memory and counsellor review are available.

---

## 4. Using it (learners)

- **Slash commands:**
  - `/assess` takes the assessment.
  - `/compare A vs B` compares two options.
  - `/roadmap <option>` builds a 12-month plan.
  - `/report` creates the counselling report.
  - `/scholarships`, `/exams` and `/skillgap` run the career skills.
- **Sidebar:**
  - **Take the assessment**, **Journey**, **Scenario Lab**.
  - **Follow-ups:** turn on suggestions, create your own, send now, pause, delete.
  - **Settings:** voice and speed; memory; connectors; export or delete data; security; insights.
- **Files:** PDF (including scans), JPG, PNG, WEBP, HEIC, DOCX, TXT and CSV. Up to 5 files, 10 MB each. Files are never stored on the server; only the extracted facts are saved.

## 5. Using it (counsellors)

1. Open `/counsellor` and enter the access code, or sign in with a counsellor email.
2. Each item in the queue shows:
   - the profile, with any "not yet stated" basics flagged;
   - the assessment, with quality notes;
   - the shortlist, plan and the learner's note.
3. Edit the summary, then **Approve** or **Request changes**.

## 6. Editable data (no code changes)

| File | Contents |
|---|---|
| `data/catalog.json` | 39 courses and careers: fees, eligibility, outcomes, RIASEC fit. Admins can also update it via `PUT /api/admin/catalog`, which archives the previous version. |
| `data/assessment-icp-v1.items.json` / `.key.json` | Question bank and answer key. The key is server-only. |
| `data/exams.json` | 29 exams: windows and official sites. The research tool also uses these sites. |
| `data/funding.json` | Scholarship and loan schemes. |
| `data/app.json` | Starters, slash commands and the 5 follow-up templates. |

Every file is validated on load. A bad edit keeps the last good version.

## 7. Testing

| Suite | Command | Result (29 Nov 2026) |
|---|---|---|
| TypeScript | `npm run typecheck` | 0 errors |
| Lint | `npm run lint` | 0 errors, 0 warnings |
| Unit tests | `npm test` | **21/21** (schedules, notifications, read-aloud text, voice commands in English/Hindi/Telugu, web requests, direct site opening, spoken assessment answers, barge-in vs echo, varied replies) |
| Agent evaluation (20 scenarios + guest limit) | `npm run eval` | see `evals/reports/` — latest run in REPORT.md §6 |
| Browser end-to-end (Selenium), **on Supabase** | assessment → shortlist → compare → plan → report → counsellor approval → learner notified → mobile | **17/17 steps**, 0 JS errors |
| Browser: voice mode v2 (Chrome, scripted microphone) | natural voice greeting; own echo ignored; **barge-in by voice in 0.5 s** and the interruption answered; natural voice down → device voice; Hindi (hi-IN) commands + Hindi answer; Telugu (te-IN) commands + Telugu answer; web: page read + site opened / Open button; **assessment fully by voice**: 48 questions, go back, pause, resume, submit → results spoken with 1 AI call + starts speaking before the answer finishes; "open youtube" opens directly (0 AI calls); free wording ("pull up the page that shows how far I've come") → counsellor opens Journey itself | **35/35** |
| Backup key | key 1 made invalid on purpose | both questions answered via key 2 ("switching to backup Gemini key"), key 1 restored | Pass |
| Groq last resort | both Gemini keys made invalid on purpose | English and Hindi questions answered by `groq:openai/gpt-oss-120b` in 1.6–2.4 s; keys restored | Pass |
| Password reset (API) | code request for a real and a non-existent email; wrong code; short password; right code; reuse; old vs new password | identical replies (no account leak); "4 attempts left"; rejected; signed in; refused; 401 / 200 | Pass |
| Account, reset, 404 (browser) | 404 page + its links; Forgot password → code → new password → signed in; Delete account disabled until password + DELETE; deleted → signed out + message | **8/8** |
| Delete account (API) | no session; no DELETE; wrong password; correct; rate limit | 401; 400; 401; 200 + all rows gone + cookie cleared; 429 | Pass |
| Backups | plain + encrypted backup of all 9 tables; restore with wrong passphrase; dry run; account deleted → restored → original password works | refused; nothing written; restored | Pass |
| Error tracking | browser error with a fake key + email; Insights as counsellor; as guest | recorded, grouped, key and email scrubbed; shown; 403 | Pass |
| Voice web requests | "open the JEE Main / IIT Hyderabad website and read it", "search for NEET 2027 exam date" | read + summarised aloud; site opened (or Open button) every time | 3/3 |
| Browser: voice mode v1 (Chrome, scripted microphone) | guest → asked to log in; greeting; English (en-IN); open journey / settings / close / light + dark / new chat / previous chat / help / repeat by voice; commands make **0** API calls; a question makes exactly **1** chat request and is spoken back (2.1 s); mute, unmute, silence, expand, goodbye, end; unsupported browser → clear message; mobile layout | **32/32**, 0 console errors |
| Browser: guest privacy, limit, theme, recovery | old guest data purged; guest chat kept only in the tab; 6th question → login; light mode; 2 network failures recovered silently; all failed → calm answer + Retry; mobile | **14/14** |
| Speed (signed in, 6 everyday questions) | what is NEET, profile intake, B.Pharm vs Nursing, JEE dates (web), study tips, 2+2 | **1.6 – 6.6 s** each (was up to 42 s) |
| Browser: document upload, follow-ups | upload a photo → card; turn on → send now → continue in chat | Pass |
| Security: web reader | 9 internal/attack URLs (localhost, 127.0.0.1, ::1, 10.x, cloud metadata, hex IP, file://, credentials, odd ports) | All blocked; public page read |
| Dependencies | `npm run audit` | 0 vulnerabilities |

## 8. Push to GitHub

The repository is about **1.3 MB**, because `node_modules`, `.next`, `.env*`, `.data/` and eval reports are git-ignored. That is well under GitHub's 100 MB per-file limit. Don't add the original `counsellor_agent.zip` (523 MB) to the repository.

```bash
cd ~/Downloads/counsellor_agent

# 1. Check that nothing large or secret is staged
git status
git check-ignore .env.local && echo ".env.local is ignored ✔"
find . -path ./node_modules -prune -o -path ./.next -prune -o -type f -size +50M -print   # should print nothing

# 2. Commit
git add -A
git commit -m "Career Counsellor agent: research, documents, follow-ups, notifications, monochrome UI, tests"

# 3. Create an empty repository on github.com (no README), then:
git branch -M main
git remote add origin https://github.com/<your-username>/career-counsellor.git
git push -u origin main
```

**If a push is ever rejected for size:**
- Find the large file with `git rev-list --objects --all | git cat-file --batch-check='%(objecttype) %(objectname) %(objectsize) %(rest)' | sort -k3 -n | tail -5`.
- Remove it with `git rm --cached <file>`, add it to `.gitignore`, then `git commit --amend` and push again.
- Use Git LFS (`git lfs track "*.zip"`) only if a large file really must be versioned.

## 9. Known limitations

- **Free-tier Gemini keys** have small per-minute limits. Everyday questions stay under 20 s; when every model is busy the agent gives a Limited-mode answer with **Retry** rather than waiting. A paid key removes this.
- Fees, cut-offs and dates are indicative; the agent cites official sites and tells learners to verify them.
- The psychometric instrument is an indicative in-house profiler, not a licensed clinical tool. A licensed instrument can be plugged into `/data`.
- Rate limits and login lockouts are per server instance. Use Redis when running several instances.
- Follow-ups run while the app is open, and hourly in the background only when `CRON_SECRET` and a scheduler are configured.
- Voice mode works in Chrome, Edge and Safari (Firefox has no built-in speech recognition) and needs microphone permission. It was tested with a scripted microphone in Chrome; give it a real spoken run-through on the demo laptop before presenting.

## 10. Troubleshooting — small issues and how to fix them

None of these show an error to the learner; they are what you may notice as the operator.

| What you see | Why | How to fix |
|---|---|---|
| Answer has a small **"Quick answer · full AI answer available on Retry"** badge, or "temporarily unavailable (model quota)" | Every Gemini model for every configured key was busy or out of quota (free keys: ~10–15 requests/minute, web search has much smaller limits, plus a daily cap). | Press **Retry** after a few seconds. Add `GEMINI_API_KEY_2` (a key from a different Google project) for automatic failover. For demos/production use a paid key (aistudio.google.com/apikey → billing). Check `/api/health` for each model's status. |
| "I couldn't reach the counsellor service just now…" with **Retry** | The browser lost the connection to the server 3 times in a row (Wi-Fi drop, server stopped). | Check the server is running (`npm start`), then press **Retry**. |
| Changed `GEMINI_API_KEY` but nothing changed | Hosted deployments (Vercel etc.) read keys at deploy time. | Locally: just save `.env.local`. On a host: update the environment variable and redeploy. |
| New key answers slowly at first | The first message with a new key asks Google which models it may use (≈1 s) and tries them. | Nothing to do — it is cached for 6 hours. |
| Read-aloud uses a robotic voice | The Gemini speech model's quota is used up, so the browser voice takes over. | Wait (quota resets daily) or use a paid key. |
| Guest says "I've used my 5 free questions" | Guest limit (5 per day, per device). | Log in (free). The limit resets after 24 h. To change it, edit `GUEST_LIMIT` in `src/app/api/chat/route.ts`. |
| Follow-ups / counsellor review ask to log in | These save data, and guests' data is never stored. | Log in. |
| Follow-ups don't run while nobody has the app open | No background scheduler configured. | Set `CRON_SECRET` and an hourly call to `/api/automations/cron` (`vercel.json` does this on Vercel). |
| `Invalid API key` from Supabase after changing Supabase keys | `NEXT_PUBLIC_*` values are built into the app. | Run `npm run build` again, then `npm start`. |
| A Supabase table is missing | Schema not applied to a new project. | `npm run db:setup` (needs `SUPABASE_ACCESS_TOKEN` or `SUPABASE_DB_URL`). |
| `Port 3000 already in use` on `npm start` | An older server is still running. | `kill $(pgrep next-server)` then `npm start`. |
| **Voice** button asks to log in | Voice mode is for logged-in learners only. | Log in, then press **Voice** again. |
| Voice mode says "Voice mode needs … Chrome, Edge or Safari" | Firefox has no built-in speech recognition. | Use Google Chrome, Microsoft Edge or Safari. Typing still works everywhere. |
| Voice mode says the microphone is blocked | The browser's microphone permission was denied. | Click the lock/mic icon in the address bar → allow the microphone → press **Try again**. Voice needs `https://` or `localhost`. |
| Voice mode says it needs an internet connection | Chrome's speech recognition runs on Google's servers. | Check the connection, then press **Try again**. |
| Voice in Hindi/Telugu is silent or shows "No Telugu voice on this device" | The natural AI voice is unavailable (quota) and this device has no Hindi/Telugu voice installed. | Answers still show on screen. Add a backup key, or install the language voice (Windows: Settings → Time & language → Speech; Android/Chrome have them built in). |
| The voice talks over me / stops by itself | Laptop speakers echo into the microphone. | It ignores its own echo, but headphones give the best experience. You can always tap the orb. |
| Voice mode shows **Paused** after a while | It stops listening after 2 minutes of silence, to save the microphone and battery. | Tap the orb or the mic button to continue. |
| "Password reset by email isn't available right now" | `RESEND_API_KEY` isn't set on the server. | Add `RESEND_API_KEY` (and `EMAIL_FROM` with a domain verified in Resend), then redeploy. For local testing only, `EMAIL_DEV_LOG=1` writes the code to the server log. |
| The reset email never arrives | Resend's test sender (`onboarding@resend.dev`) only emails the Resend account owner; or it went to spam. | Verify your domain in Resend (Domains → Add domain → add the DNS records) and set `EMAIL_FROM` to an address on it. |
| "Too many attempts" when deleting an account or resetting | Built-in rate limits (5 deletions / 10 min, 5 code requests / 10 min). | Wait 10 minutes. |
| Nightly backup workflow fails | Repository secrets missing. | GitHub → Settings → Secrets and variables → Actions: add `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BACKUP_PASSPHRASE` (12+ characters; keep it safe, you need it to restore). |
| Old chats vanished after logging out, or a guest's chat vanished after closing the tab | By design: a guest's chat lives only in that browser tab (it survives reloads, not closing). | Log in to keep chats permanently — saved chats come back on every login. |
