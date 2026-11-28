# Security & Bug Audit Report

**Project:** Career & Education Counsellor Agent  
**Date:** 2026-11-28  
**Verification:** `npm run lint` (0 errors/warnings), `npx tsc --noEmit` (0 errors), and live Playwright browser checks on `http://localhost:3000/`.

---

## 1. Security Controls Implemented & Verified

| Control | Implementation | Location |
| :--- | :--- | :--- |
| **HTTP Security Headers** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-XSS-Protection: 1; mode=block`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Strict-Transport-Security`, `Permissions-Policy` | `next.config.ts` |
| **Signed HTTP-Only Sessions** | HMAC-SHA256 signed `cc_session` cookie (`httpOnly: true`, `sameSite: "lax"`, `secure` in production, 7-day expiry) verified via `crypto.timingSafeEqual` | `src/lib/auth.ts`, `src/app/api/auth/route.ts` |
| **Password Hashing** | Per-user 16-byte random salt + `crypto.scryptSync(..., 64)` + `crypto.timingSafeEqual` | `src/lib/auth.ts` |
| **Per-User Data Isolation** | `GET /api/sessions`, `POST /api/sessions`, and `DELETE /api/sessions` require verified `authUser.id`, filter by `.eq("user_id", authUser.id)`, and scope DB row IDs as `${user_id}::${session_id}`. Client `localStorage` is also namespaced per `userId`. | `src/app/api/sessions/route.ts`, `src/app/page.tsx` |
| **Bounded Rate Limiting** | Sliding-window IP rate limiting on `/api/chat` (30/min), `/api/auth` (20/min), `/api/sessions` (60/min GET/POST, 30/min DELETE), and `/api/mcp` (60/min) with automatic expired-entry pruning above 2,000 keys | `src/lib/security.ts` |
| **Prompt Injection & Secret Protection** | Detects instruction-override / system-prompt / env-extraction patterns before model execution; treats uploaded files as untrusted data | `src/lib/security.ts`, `src/app/api/chat/route.ts` |
| **Upload & Input Sanitization** | Strips control characters (`sanitizeText`), enforces 10MB base64 ceiling and 5-attachment cap, and blocks active-content MIME types (`image/svg+xml`, `text/html`) to prevent stored XSS | `src/lib/security.ts` |
| **Email Validation** | Enforces strict email format validation (`isValidEmail`) on Google/Gmail auth sync | `src/app/api/auth/route.ts`, `src/lib/security.ts` |

---

## 2. Bugs Found & Resolved

1. **Cross-User Session Leakage & Overwriting in Supabase / `localStorage`**
   - *Bug*: `GET /api/sessions` and `DELETE /api/sessions` queried `counselling_sessions` without filtering by `user_id`, and the client shared one global `localStorage` key across accounts.
   - *Fix*: Enforced `user_id` ownership and `${user_id}::${id}` scoped keys in `src/app/api/sessions/route.ts`, plus per-user `localStorage` namespaces and automatic workspace switching on login/logout in `src/app/page.tsx`.
2. **Firebase `signInWithRedirect` `sessionStorage` Partitioning Error**
   - *Bug*: Cross-origin redirect to `firebaseapp.com/__/auth/handler` failed in modern storage-partitioned browsers (`Unable to process request due to missing initial state`), and the header did not sync via `onAuthStateChanged`.
   - *Fix*: Switched to `signInWithPopup` (with `prompt: "select_account"` and automatic `signInWithRedirect` fallback if blocked) and added `subscribeFirebaseAuth` (`onAuthStateChanged`) in `src/lib/firebase.ts` and `src/app/page.tsx`.
3. **Strengths Check-in Infinite Loop & 9-Question Tedium**
   - *Bug*: `normalizeTyposAndSemantics()` normalized `"psychometric"` to `"assessment"`, preventing `lower.includes("psychometric assessment ratings")` from matching and re-showing the check-in card repeatedly.
   - *Fix*: Fixed the submission detector in `src/app/api/chat/route.ts` and redesigned `src/components/PsychometricCard.tsx` into a 1-screen **AI Strengths & Career Profiler**.
4. **KV Session Memory Loss & `500 SERVER_ERROR` on Upstream Model Errors**
   - *Bug*: Follow-up prompts like `"tell me"` lost prior context when `buildResilientFallback()` didn't persist to KV memory, and non-503 Gemini errors threw `500 SERVER_ERROR` or popped up the API key modal in new tabs.
   - *Fix*: Added `src/lib/kv-cache.ts` (`getSessionMemory`, `setSessionMemory`), persisted fallback replies to KV memory, and removed the auto-popup API key modal on chat errors.
5. **Mobile Clipping & Duplicate Modal Markup**
   - *Bug*: Progress Tracker and Live Outputs were locked to a desktop-only right sidebar, and `src/app/page.tsx` contained duplicate `progress`/`humanSupport` modal blocks.
   - *Fix*: Consolidated **Agentic Progress**, **Live Outputs**, and **Satisfaction score** into the Progress Tracker modal with `max-h-[88dvh] overflow-y-auto`, and removed the duplicate blocks.
6. **Code Hygiene & Dead Code Removal**
   - Removed unused `src/lib/supabase-browser.ts`, removed `TEST_ACCOUNTS`, removed unused `getResponseCache` reference in `src/app/api/chat/route.ts`, and added rate-limit map pruning + SVG/HTML upload blocking in `src/lib/security.ts`.
