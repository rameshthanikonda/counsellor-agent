# Security

This document sets out the threat model, the controls in place and the remaining risks for Career Counsellor. Learners (often minors) share marks, family budgets and career goals with the agent. That data is sensitive, and every control below exists to protect it.

## Reporting a vulnerability

Email **info@waecs.in** with the subject "Security". Include steps to reproduce. Please don't publish details before a fix. We aim to acknowledge within 2 working days.

## Threat model (STRIDE)

| Threat | Example attack | Controls | Where |
|---|---|---|---|
| **Spoofing** | Signing in as another learner by sending their email | Google sign-in is accepted only with a Firebase ID token verified on the server (RS256 signature, audience, issuer, expiry). Sessions are HMAC-signed, httpOnly, SameSite=Lax cookies, `Secure` in production. Passwords are hashed with scrypt and compared in constant time. | `src/lib/server/auth.ts`, `src/app/api/auth/route.ts` |
| | Guessing passwords or the counsellor code | Lockout after 5 failures for 15 minutes (per email, and per IP for the counsellor code). Rate limits on auth. Failures are written to the security log. | `auth.ts`, `api/auth` |
| **Tampering** | Cross-site request forgery against cookie-authenticated APIs | The proxy rejects state-changing `/api/*` requests whose `Origin` doesn't match the host. Cookies are SameSite=Lax. | `src/proxy.ts` |
| | Malformed or oversized input | Every API input is validated with zod schemas. The proxy caps body sizes per route (16 MB chat, 64 KB voice, 1 MB elsewhere). Control characters are stripped. | `orchestrator.ts`, `proxy.ts`, `security.ts` |
| | Disguised file uploads (e.g. HTML renamed `.pdf`) | MIME allow-list (PDF, PNG, JPEG, WEBP, GIF, HEIC, DOCX, text). SVG and HTML are blocked. Word files are converted to plain text on the server (only `word/document.xml` is read; no macros or embedded objects; decompression capped at 20 MB). The real bytes are checked against the declared type (PDF, PNG, JPEG, GIF, WEBP signatures). Size and count limits apply. | `security.ts` |
| | Editing course data to mislead learners | Only admins can update the catalogue. Each update is schema-validated and the previous version is archived. Every change is logged. | `repository.ts`, `api/admin/catalog` |
| | Profile poisoning through someone else's document | The document reader saves facts by code, only into empty fields, never over what the learner said; a document in another person's name, or one read with low confidence, saves nothing, and any profile change the model attempts from it in that turn is reverted. Roll numbers, ID numbers, addresses and dates of birth are never extracted. | `server/documents.ts`, `orchestrator.ts` |
| **Repudiation** | "I never approved that report" | Reviews record the reviewer's name and timestamp. Security events (failed logins, lockouts, blocked injections, catalogue edits) are logged. Agent runs are traced. | `store.ts` |
| **Information disclosure** | Reading other learners' chats or memories | Memory and history are scoped to the signed-in user or to a random httpOnly device ID. A request without an owner never reads or writes memory. Review status needs a per-report secret token, stored only as a SHA-256 hash (`token_hash` column, never returned to counsellors). | `auth.ts` (`resolveOwner`), `api/memory`, `api/reviews` |
| | Reading the database with the public Supabase key | All `cc_*` tables have RLS enabled, no policies, and `revoke all` from `anon` and `authenticated`. Only the server's service-role key can read them. | `supabase/schema.sql` |
| | Prompt injection to extract the system prompt or keys | Explicit extraction attempts are refused before reaching the model and logged. Uploaded documents are treated as data. The verifier redacts anything shaped like an API key, token or private key from every answer. | `security.ts`, `verifier.ts` |
| | Stealing the assessment answer key | The key lives only in `data/assessment-icp-v1.key.json`, read by server-only code. `/api/assessment` serves items without answers. | `server/assessment.ts` |
| | Clickjacking and content injection | CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), `X-Frame-Options: DENY`, `nosniff`, a referrer policy, a permissions policy and HSTS. No API caching (`no-store`). | `proxy.ts`, `next.config.ts` |
| | Server-side request forgery through the agent's web reader | Only http/https on ports 80/443. Credentials in URLs rejected. Every hostname and every redirect hop is resolved, and private, loopback, link-local (cloud metadata), CGNAT, multicast and reserved addresses are refused. No cookies sent. 12 s timeout, 2 MB cap, HTML only. Tested against localhost, 127.0.0.1, ::1, 10.x, 169.254.169.254, hex-encoded IPs and file://. | `server/browser.ts` |
| | Abuse of the scheduler | `/api/automations/cron` needs `CRON_SECRET` (constant-time compare; failures logged). Automations are scoped to their owner. 12 per owner. Runs are rate-limited and time-bounded. Anonymous visitors cannot create them. | `api/automations/*`, `server/automations.ts` |
| **Denial of service** | Flooding the agent or exhausting AI quota | Per-owner and per-IP rate limits. A 58-second time budget per agent turn. Bounded tool rounds (6). Model fallback with cooldowns. Limited mode keeps the core tools working when AI quota runs out. | `orchestrator.ts`, `llm.ts` |
| **Elevation of privilege** | A learner calling counsellor or admin APIs | Role checks on every privileged route (`isCounsellor`, `role === "ADMIN"`). Roles come only from the signed session, the counsellor code or env allow-lists, never from client input. | `api/reviews`, `api/admin/*` |
| **AI-specific** | Harmful or misleading advice (promises of admission or salary, cheating help) | Policy in the system prompt. A deterministic verifier detects guarantee language (English and Hindi), checks that figures are grounded and that the answer is in the right language, then rewrites once. Firm refusal of cheating. Distress responses point to Tele-MANAS 14416 / 112. A human counsellor must approve every report. | `prompt.ts`, `verifier.ts`, `/counsellor` |

## Secrets

- Secrets are read only from environment variables (`.env.local`), which are git-ignored. `.env.local.example` contains no values.
- `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `AUTH_SECRET` and `COUNSELLOR_ACCESS_CODE` are used only in server modules marked `import "server-only"`. The build fails if a client component imports them.
- Production refuses to sign sessions without an `AUTH_SECRET` of 32 or more characters.
- **Rotate** `AUTH_SECRET` and `COUNSELLOR_ACCESS_CODE` before go-live. Rotating `AUTH_SECRET` signs everyone out.

## Data handling

- **Stored:** follow-ups and their last 5 results, the learner's latest session snapshot (so scheduled runs have context), profile facts, assessment results, plans, reports (for review), satisfaction ratings, memories (deletable by the learner in Settings → Personalization), and agent traces (tool names, latency, token counts; no message text).
- **Not stored on the server:** uploaded files and the content of anonymous chats, which stays in the learner's own browser.
- **Learner controls:** export all chats, delete all chats, delete individual or all memories, and switch memory off.
- **Third parties:** Google Gemini (answer generation, reader voice, embeddings). Only the conversation and attachments needed for the current reply are sent.

## Verification

- `npx tsc --noEmit` and `npx eslint src`: 0 errors.
- `python3 evals/run_evals.py`: guardrail, injection, eligibility and multilingual scenarios (see `evals/`).
- `npm audit --omit=dev`: run before every release and fix high or critical findings.

## Residual risks

- Rate limits and lockouts are kept in memory per server instance. Use Redis or Upstash when running several instances.
- The local file store (`.data/`) isn't encrypted at rest (file mode 600). Use Supabase in production.
- The CSP allows `'unsafe-inline'` scripts because Next.js injects inline bootstrap scripts. A nonce-based CSP is the next step.
- The web reader resolves DNS before connecting; a hostile DNS server could in theory rebind between check and connect. Run it behind an egress proxy that blocks private ranges for defence in depth.
- Session state is sent by the browser, so a learner can alter their own state. This only affects that learner's session, and counsellors see exactly what was submitted.
