# Career Counsellor Agent: Project Report

**Updated:** 29 November 2026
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

## 5. Open items for the client

1. **Licensed psychometric instruments.** Confirm which instruments may be used. The built-in profiler is indicative: its items were written for this app, plus public-domain IPIP items.
2. **Course data.** Confirm the source and update process for a maintained course and labour-market database.
3. **Gemini.** Get a production (paid) API key, and choose the hosting model (file store vs Supabase).
4. **Counsellors.** Decide on onboarding (access code vs named accounts via `COUNSELLOR_EMAILS`) and whether email or WhatsApp notifications are needed.
