# Career Counsellor Agent — Project Report

**Prepared:** November 28, 2026  
**Project:** `counsellor_agent` (Data-Driven AI Career & Education Counsellor)

---

## 1. Executive Summary
The **Career Counsellor Agent** is a full-stack, multimodal AI web application designed to guide undergraduate (UG) students, postgraduate (PG) aspirants, and working professionals through course selection, career transitions, and 12-month action planning. Built with a ChatGPT-inspired pure-black interface, the agent combines **Google Gemini function-calling**, **live Google Search grounding**, **quantitative psychometric & cosine-similarity matching**, **multimodal document analysis (PDF/image/text)**, and **downloadable green-themed PDF dossiers**.

---

## 2. Tech Stack

| Layer | Technology / Library | Version | Purpose |
|---|---|---|---|
| **Framework** | Next.js (App Router, Turbopack) | `16.4.6` | Full-stack React framework & `/api/chat` API route |
| **UI Library** | React / React DOM | `19.3.0` | Interactive client UI, hooks, and state management |
| **Language** | TypeScript | `^5` | End-to-end type safety (`src/lib/types.ts`) |
| **Styling** | Tailwind CSS + `@tailwindcss/turbopack` | `4.3.3` | Pure-black theme, responsive sidebar, animations |
| **Icons & Markdown** | `lucide-react`, `react-markdown`, `remark-gfm` | `^1.82.0`, `^10.1.0`, `^4.0.1` | Minimal UI icons and rich Markdown tables/lists |
| **AI & Grounding** | `@google/genai` (`gemini-3.8-flash`) | `^3.6.1` | Multi-turn tool calling, multimodal `inlineData`, Google Search |
| **Database** | `@supabase/supabase-js` | Latest | Cloud session persistence (`counselling_sessions` table) |
| **PDF Generation** | `jspdf`, `jspdf-autotable` | `^4.2.1`, `^5.0.9` | Client-side green-themed Career Counselling Report PDF |
| **Linting** | ESLint (`eslint-config-next`) | `^9` / `16.4.6` | Code quality and React Hooks/purity checks |

---

## 3. Architecture & File Structure

- **`src/app/page.tsx`**: Main ChatGPT-style workspace featuring a pure-black theme, collapsible desktop/mobile sidebar, typewriter composer, prompt queueing, drag-and-drop file upload, Web Speech API voice input, `speechSynthesis` read-aloud, and Profile / How It Works / Guardrails / Privacy Policy modals.
- **`src/app/api/chat/route.ts`**: Autonomous agent orchestrator supporting up to 5 chained tool-call rounds, multimodal `inlineData` (PDFs/images), live Google Search grounding (`search_web_evidence`), `20s` timeout protection, and a resilient local fallback (`buildResilientFallback`).
- **`src/components/Sidebar.tsx`**: Collapsible sidebar with simplified menu (**Assessment**, **Courses**, **Roadmap**, **Report**), **Pinned** & **Recent** chat history, and bottom **Profile**, **How it works**, **Guardrails**, **Privacy Policy**, and copyright footer.
- **`src/components/PsychometricCard.tsx`**: Interactive 1–5 rating widget capturing RIASEC interest and aptitude signals in ~20 seconds.
- **`src/components/ReportPreviewCard.tsx`**: Compact emerald-green report summary card with one-click **Download PDF**.
- **`src/lib/matching-engine.ts`**: Deterministic scoring engine (`computePsychometricScores`, `matchOptionsToLearner`, `build12MonthActionPlan`) using cosine similarity, eligibility, and budget affordability checks.
- **`src/lib/knowledge-base.ts`**: Curated structured dataset of UG, PG, and Career transition pathways (`COURSE_AND_CAREER_DB`).
- **`src/lib/pdf-report.ts`**: Generates multi-section, emerald/forest-green PDF dossiers with profile summary, psychometric breakdown, comparison tables, Q1–Q4 milestones, and guardrails.
- **`src/lib/supabase.ts` & `supabase/schema.sql`**: Supabase client and SQL schema for `counselling_sessions` with automatic `localStorage` fallback.

---

## 4. Key Implemented Features

### Autonomous Agent Capabilities (Zero Manual Intervention)
1. **Adaptive Query Handling**: Answers open-ended or comparative questions (e.g., *MPC vs BiPC*) directly with tailored Markdown tables instead of forcing a rigid template.
2. **Live Google Search Evidence (`search_web_evidence`)**: Automatically fetches up-to-date college rankings (NIRF), fees, cutoffs, and source citations using Gemini Google Search grounding.
3. **Silent Profile Extraction (`update_learner_profile`)**: Automatically captures name, learner category, education, stream/role, experience, budget, interests, and goals into session state.
4. **Psychometric & Quantitative Matching**: Triggers the interactive assessment card, computes Holland Codes (RIASEC), and ranks options with match percentages and budget status (`Within Budget`, `Stretch`, `Above Budget`).
5. **Multimodal Document & Image Analysis**: Accepts PDFs (resumes, marksheets, transcripts), images, and text/CSV/Markdown files via upload or drag-and-drop and analyzes them directly.
6. **Resilient Fallback**: Automatically falls back to the local matching engine and informational Q&A if Gemini hits a temporary `503` spike or timeout.

### User Experience & Productivity
- **Prompt Queueing**: Queue follow-up prompts while the agent is still responding; they execute automatically in sequence.
- **Voice Input & Read Aloud**: Microphone dictation (`SpeechRecognition`) and per-message **Read / Stop** (`speechSynthesis`).
- **Session Management**: Pin important chats, switch between saved sessions, and sync across `localStorage` and Supabase.
- **Green Aesthetic PDF Report**: One-click export of a clean, structured career dossier.

---

## 5. Guardrails & Privacy
- **Zero Guesswork**: Recommendations are grounded in stated user inputs, tool outputs, and verified search evidence.
- **No Outcome Guarantees**: Salary and admission figures are framed as historical/market ranges.
- **Indicative Psychometrics**: Explicitly notes that ratings are indicative guidance tools, not licensed clinical instruments.
- **Human Counsellor Checkpoint**: Recommends human review before major academic or career commitments.

---

## 6. Verification & Setup
- **Checks Passed**: `npm run lint` (0 errors) and `npx tsc --noEmit` (0 errors).
- **Environment Variables (`.env.local`)**: `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.8-flash`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- **Database Setup**: Run `supabase/schema.sql` in the Supabase SQL Editor to enable cloud session persistence.
