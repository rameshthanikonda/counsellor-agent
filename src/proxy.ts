import { NextRequest, NextResponse } from "next/server";

/**
 * Edge security layer (runs before every route):
 *  1. CSRF: state-changing API requests from a browser must come from this origin.
 *  2. Body-size limits per route (defence against memory exhaustion).
 *  3. Anonymous device id (httpOnly) so memory/history work without an account.
 *  4. Security headers incl. a Content Security Policy.
 */

const MB = 1024 * 1024;
const BODY_LIMITS: [RegExp, number][] = [
  [/^\/api\/chat/, 16 * MB], // attachments (base64) up to ~10 MB
  [/^\/api\/tts/, 64 * 1024],
  [/^\/api\/admin\/catalog/, 2 * MB],
  [/^\/api\//, 1 * MB],
];

const DEVICE_COOKIE = "cc_did";

function csp(dev: boolean) {
  const firebase = "https://*.firebaseapp.com https://*.googleapis.com https://apis.google.com https://www.gstatic.com";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""} https://apis.google.com https://www.gstatic.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "media-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src 'self' ${firebase} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com wss://generativelanguage.googleapis.com http://127.0.0.1:47821${dev ? " ws: wss:" : ""}`,
    "frame-src https://*.firebaseapp.com https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function deny(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();
  const isApi = pathname.startsWith("/api/");

  if (isApi && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    // CSRF: browsers always send Origin on cross-site POST/PATCH/DELETE. Non-browser clients (evals, scripts) send none.
    const origin = req.headers.get("origin");
    if (origin) {
      let ok = false;
      try {
        ok = new URL(origin).host === req.headers.get("host");
      } catch {
        ok = false;
      }
      if (!ok) return deny(403, "CSRF_BLOCKED", "Cross-site request blocked.");
    }
    const len = Number(req.headers.get("content-length") || 0);
    const limit = BODY_LIMITS.find(([re]) => re.test(pathname))?.[1] ?? MB;
    if (len > limit) return deny(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
  }

  const res = NextResponse.next();
  if (!req.cookies.get(DEVICE_COOKIE)) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    res.cookies.set(DEVICE_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 365 * 24 * 3600 });
  }
  res.headers.set("Content-Security-Policy", csp(process.env.NODE_ENV !== "production"));
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=(self), payment=(), usb=()");
  if (isApi) res.headers.set("Cache-Control", "no-store");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
