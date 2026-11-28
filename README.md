# Career & Education Counsellor Agent

An AI-first, agentic career and academic counselling platform built with **Next.js 16 (App Router + Turbopack)**, **Google Gemini**, **Firebase Authentication**, **Supabase (Per-User Private Storage)**, and an **MCP (Model Context Protocol) JSON-RPC 2.0** tool server.

---

## Key Features

- **Agentic Career Counselling Chat (`/api/chat`)**:
  - Handles direct comparative questions (e.g., 12th-grade UG degree comparisons, JEE vs BITSAT, fees, eligibility, ROI), live web evidence (`search_web_evidence`), file/PDF/image analysis, and personalized counselling workflows.
  - **KV Session Memory (`src/lib/kv-cache.ts`)**: Preserves per-session context (`lastAttachmentNames`, `lastAssistantReply`, `lastTopic`, `recentUserPrompts`) so short follow-up prompts (`"tell me"`, `"explain"`) remember prior turns and uploaded files.
  - **Resilient Fallback Engine**: Automatically serves structured domain comparisons, RIASEC scoring, roadmaps, and PDF reports when the upstream Gemini model is unavailable or rate-limited.
- **1-Screen AI Strengths & Career Profiler (`src/components/PsychometricCard.tsx`)**:
  - Replaces multi-step questionnaires with 6 interactive strength clusters + an optional 1-line goal input to compute a full **RIASEC / Holland Code** signature and match pathways in one click.
- **Progress Tracker & Live Outputs (`src/components/JourneyPanel.tsx`)**:
  - Tracks all 5 agentic stages (*Learner Intake*, *Strengths Engine*, *AI Course Matcher*, *Strategic Roadmap*, *Counselling Dossier*), live outputs, and satisfaction rating inside a mobile-responsive modal.
- **12-Month Visual Roadmap & Green PDF Report (`src/components/RoadmapFlowchart.tsx`, `src/components/ReportPreviewCard.tsx`)**:
  - Generates interactive Q1–Q4 execution roadmaps and downloadable `jsPDF` counselling dossiers.
- **Firebase Google Auth + Per-User Private Supabase Data**:
  - **Authentication**: Uses Firebase Authentication (`signInWithPopup` + `onAuthStateChanged` + `getRedirectResult` fallback) for Google Sign-In (`src/lib/firebase.ts`), plus email/password registration & sign-in via `scrypt` + `timingSafeEqual` (`src/lib/auth.ts`).
  - **Per-User Isolation**: Every user's sessions are strictly isolated by `user_id` and scoped session IDs (`${user_id}::${session_id}`) in `/api/sessions` and per-user `localStorage` namespaces.
- **MCP JSON-RPC 2.0 Server (`/api/mcp`)**:
  - Exposes `assess_psychometric_profile`, `match_courses_and_careers`, `generate_12_month_roadmap`, and `run_career_skill` (`scholarship_and_loan_matcher`, `skill_gap_analyzer`, `exam_and_timeline_planner`).

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure `.env.local`
Create `.env.local` in the project root:

```env
# Gemini API (optional — resilient fallback works even without it)
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash

# Signed Session Cookie Secret (required in production)
AUTH_SECRET=your_long_random_secret

# Firebase Authentication (Web App)
NEXT_PUBLIC_FIREBASE_API_KEY=your_firebase_api_key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-project-id
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id

# Supabase (Per-User Session Persistence & Activity Logs)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

> **Firebase Console Setup**: Enable **Google** under **Authentication → Sign-in method** and ensure `localhost` is listed under **Authentication → Settings → Authorized domains**.

### 3. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

### 4. Verify Code Quality
```bash
npm run lint
npx tsc --noEmit
```

---

## Project Structure

- `src/app/page.tsx` — Main chat UI, Firebase auth sync, per-user workspace isolation, modals, and voice reader
- `src/app/api/chat/route.ts` — Gemini tool-calling agent, KV memory integration, typo normalization, and resilient fallback
- `src/app/api/auth/route.ts` — Signed HTTP-only `cc_session` cookie issuance, credential hashing, and Google/Gmail session sync
- `src/app/api/sessions/route.ts` — Per-user private CRUD for `counselling_sessions` in Supabase
- `src/app/api/mcp/route.ts` — MCP JSON-RPC 2.0 server for counselling tools and skills
- `src/lib/firebase.ts` — Firebase Web App initialization, `signInWithPopup`, `getRedirectResult`, `onAuthStateChanged`
- `src/lib/auth.ts` — `scrypt` password hashing, HMAC-SHA256 session tokens, and audit logging
- `src/lib/security.ts` — Bounded rate limiter, prompt-injection detector, input sanitizer, attachment/MIME validator
- `src/lib/kv-cache.ts` — Bounded per-session KV memory and TTL response cache
- `src/components/PsychometricCard.tsx` — 1-screen AI Strengths & Career Profiler
- `src/components/JourneyPanel.tsx` — Agentic Progress Tracker, Live Outputs, and Satisfaction Score

See [SECURITY_AND_AUDIT_REPORT.md](./SECURITY_AND_AUDIT_REPORT.md) for the full bug & security audit report.
