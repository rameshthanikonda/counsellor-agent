# Security & Bug Audit Report

**Project:** Career Counsellor Agent
**Date:** 29 November 2026 (supersedes the 28 November report)
**Verification:**
- `tsc --noEmit` and `eslint`: 0 errors.
- Production build (`next build`).
- End-to-end API tests (27 checks, plus 10 counsellor-review checks).
- Firefox/Selenium browser walkthrough of the full learner and counsellor flow.
- Limited-mode test with every model unreachable.

---

## 1. Critical issues found and fixed

| # | Issue | Impact | Fix |
|---|---|---|---|
| 1 | **Account takeover via `mode: "gmail"` login.** `/api/auth` accepted any email sent by the browser and issued a session for it, without checking Google. | Anyone could sign in as any Google user and read that user's saved counselling chats. | The `gmail` mode was removed. Google sign-in now sends the Firebase **ID token**. The server verifies its RS256 signature against Google's published certificates, plus audience, issuer, expiry and issue time (`verifyFirebaseIdToken` in `src/lib/auth.ts`). |
| 2 | **Public "allow all" Supabase policies.** `schema.sql` granted full access to the `anon` role, whose key is shipped to every browser. | Anyone with the public anon key could read all users, password hashes and chats. | New `cc_*` tables with RLS enabled, **no policies**, and `revoke all` from `anon` and `authenticated`. Only the server (service-role key) can access data. The sessions route no longer falls back to the anon key. |
| 3 | **Login without a password check when the users table was missing.** The fallback signed in any email and password. | Anyone could impersonate any credentials account. | Accounts are stored in the app's own store (Supabase `cc_users` or the local file store), so passwords are always verified. New accounts need 8+ characters. |
| 4 | **Weak session-secret fallback in production.** | Forgeable session cookies if `AUTH_SECRET` was missing. | Production now refuses to sign sessions without a 32+ character `AUTH_SECRET`. |
| 5 | **Fake human review.** "Confirm & Request Review" only changed local UI state. | The spec's human checkpoint did not exist. | Real review workflow: `/api/reviews`, a counsellor role, the `/counsellor` portal, secret per-report status tokens, and draft vs approved PDFs. |

## 2. Correctness and quality issues fixed

1. **Fabricated psychometric scores.**
   - *Problem:* `computePsychometricScores({})` filled missing answers with defaults (50–74) and marked the assessment "completed". Reports without an assessment showed a made-up Holland code (the PDF used "I-A-E" as a default).
   - *Fix:* Scores now come only from a completed 48-item assessment scored on the server. Reports clearly say "Assessment not completed" otherwise.
2. **Answers were mostly canned keyword responses.**
   - *Problem:* The configured model (`gemini-3.8-flash`) had used its free-tier daily quota (20 requests). Every request therefore fell through to a large hardcoded keyword fallback, which gave generic answers such as a fixed Data Scientist card, invented salary figures and template tables.
   - *Fix:* A model fallback chain with cooldowns (`src/lib/llm.ts`), and an honest Limited mode that runs real tools only. The hardcoded fallback was removed.
3. **8-second model timeout.** It aborted normal tool-calling turns. Calls now get 25 s each within a 55 s turn budget.
4. **Tool errors in the middle of a turn returned HTTP 500.** Tool results are now kept: a failing tool is reported to the model, and if the model fails after tools ran, the results are summarised.
5. **Unknown targets fell back to the first database entry**, giving B.Tech answers for any unknown course. The tools now report "not found" and ask.
6. **The skill-gap tool treated interests as skills.** It now asks for the learner's actual skills.
7. **No stream eligibility.** PCB students were shown PCM-only courses. Options now carry eligible streams; ineligible ones are excluded or flagged.
8. **Stale shortlist after profile updates.** The shortlist now re-ranks when learner type, stream, budget or interests change, and reports always use a current ranking.
9. **The prompt-injection filter blocked innocent messages.** For example, `\bdan\b` refused "My name is Dan". It is now narrowed to explicit attempts to extract instructions or secrets.
10. **PDF problems:**
    - ₹ and other symbols rendered as garbage (the built-in font can't draw them);
    - the summary was cut to 3 lines and guardrails overflowed the page;
    - missing profile fields were filled with invented defaults ("India / Open", "General Exploration").

    All are fixed. The PDF also adds personality scores, review status, reviewer notes and plan statuses.
11. **Shortlist data was returned but never shown**, and there was no comparison view. Added shortlist and comparison cards.
12. **Plugin toggles had no effect.** They are now sent to the server and remove the matching tools; the setting is saved.
13. **The MCP badge always said "Connected".** It now reflects the actual tools/list result.
14. **The cookie banner covered the send button.** It has been moved above the composer.
15. **Dead code** (`kv-cache.ts`, an unused response cache, a fake MCP scoring tool) was removed.

## 3. Controls in place

| Control | Location |
|---|---|
| HMAC-signed, httpOnly, SameSite=Lax session cookie (Secure in production), 7-day expiry | `src/lib/auth.ts` |
| scrypt password hashing with timing-safe comparison | `src/lib/auth.ts` |
| Firebase ID-token verification (RS256, aud, iss, exp, iat) | `src/lib/auth.ts` |
| Counsellor access code compared in constant time; roles from env allow-lists | `src/app/api/auth/route.ts` |
| Per-IP rate limits on chat, auth, reviews, feedback, sessions and MCP | `src/lib/security.ts` and routes |
| Upload validation: MIME allow-list, SVG/HTML blocked, size and count limits | `src/lib/security.ts` |
| Review status readable only with the learner's secret token (stored hashed) or by counsellors | `src/app/api/reviews/route.ts` |
| Aptitude answer key kept server-side only | `src/lib/assessment-scoring.ts` |
| Security headers (nosniff, frame DENY, HSTS, referrer policy, permissions policy) | `next.config.ts` |

## 4. Residual risks and recommendations

- Rate limiting is in-memory per server instance. Use a shared store (Redis or Upstash) for multi-instance deployments.
- The local file store keeps data unencrypted on disk (file mode 600). Use Supabase in production.
- The browser sends session state to the server, so a learner could alter their own client-side state. This only affects their own session; counsellors see exactly what was submitted.
- Free-tier Gemini quotas can make the app enter Limited mode. Use a paid key for production.
