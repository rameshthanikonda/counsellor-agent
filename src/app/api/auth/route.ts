import { NextRequest, NextResponse } from "next/server";
import {
  AuthUser,
  getAdminSupabase,
  hashPassword,
  logUserActivity,
  markUsersTableUnavailable,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth";
import { checkRateLimit, getClientIp, isValidEmail, sanitizeText } from "@/lib/security";

function attachSessionCookie(res: NextResponse, user: AuthUser) {
  const token = signSessionToken(user);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = verifySessionToken(token);
  return NextResponse.json({ user });
}

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`auth:${getClientIp(req.headers)}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many login attempts. Please wait a minute." },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const mode = String(body?.mode || "credentials");
    const supabase = getAdminSupabase();

    if (mode === "guest") {
      const user: AuthUser = {
        id: `guest-${Date.now()}`,
        name: "Guest User",
        role: "USER",
        provider: "guest",
      };
      await logUserActivity(user.id, "LOGIN_GUEST", { name: user.name });
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    if (mode === "gmail") {
      const rawEmail = sanitizeText(body?.email, 120).trim().toLowerCase();
      if (!rawEmail || !isValidEmail(rawEmail)) {
        return NextResponse.json(
          { error: "INVALID_EMAIL", message: "Please provide a valid email address." },
          { status: 400 }
        );
      }
      const nameFromEmail = rawEmail.split("@")[0].replace(/[._-]+/g, " ");
      const displayName =
        sanitizeText(body?.name, 80) ||
        nameFromEmail.replace(/\b\w/g, (c) => c.toUpperCase()) ||
        "Gmail User";
      const userId = `gmail-${Buffer.from(rawEmail).toString("base64url").slice(0, 16)}`;

      const user: AuthUser = {
        id: userId,
        name: displayName,
        email: rawEmail,
        role: "USER",
        provider: "gmail",
      };

      if (supabase) {
        const { error } = await supabase.from("users").upsert(
          {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            provider: "gmail",
          },
          { onConflict: "id" }
        );
        if (error && (error.code === "PGRST205" || error.message?.includes("schema cache"))) {
          markUsersTableUnavailable();
        }
      }

      await logUserActivity(user.id, "LOGIN_GMAIL", { email: user.email });
      return attachSessionCookie(NextResponse.json({ user }), user);
    }

    // Credentials mode (Email or Name + Password)
    const emailOrName = sanitizeText(body?.email || body?.name, 120).trim();
    const password = typeof body?.password === "string" ? body.password : "";

    if (!emailOrName || password.length < 4) {
      return NextResponse.json(
        { error: "INVALID_INPUT", message: "Please enter both email and password (min 4 chars)." },
        { status: 400 }
      );
    }

    const isEmail = emailOrName.includes("@");
    const displayName = isEmail
      ? emailOrName
          .split("@")[0]
          .replace(/[._-]+/g, " ")
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : emailOrName;

    // User lookup / registration in Supabase
    const slugId = `user-${emailOrName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}`;
    if (supabase) {
      const { data: existing, error: fetchErr } = await supabase
        .from("users")
        .select("id, name, email, password_hash, role")
        .eq("id", slugId)
        .maybeSingle();

      if (fetchErr && (fetchErr.code === "PGRST205" || fetchErr.message?.includes("schema cache"))) {
        markUsersTableUnavailable();
      } else if (existing) {
        if (existing.password_hash && !verifyPassword(password, String(existing.password_hash))) {
          return NextResponse.json(
            { error: "INVALID_CREDENTIALS", message: "Incorrect password for this account." },
            { status: 401 }
          );
        }
        const user: AuthUser = {
          id: String(existing.id),
          name: String(existing.name),
          email: existing.email ? String(existing.email) : undefined,
          role: existing.role === "ADMIN" ? "ADMIN" : "USER",
          provider: "credentials",
        };
        await logUserActivity(user.id, "LOGIN_CREDENTIALS", { name: user.name });
        return attachSessionCookie(NextResponse.json({ user }), user);
      } else {
        const newUser: AuthUser = {
          id: slugId,
          name: displayName,
          email: isEmail ? emailOrName.toLowerCase() : undefined,
          role: "USER",
          provider: "credentials",
        };
        await supabase.from("users").insert({
          id: newUser.id,
          name: newUser.name,
          email: newUser.email || null,
          password_hash: hashPassword(password),
          role: "USER",
          provider: "credentials",
        });
        await logUserActivity(newUser.id, "REGISTER_CREDENTIALS", { name: newUser.name });
        return attachSessionCookie(NextResponse.json({ user: newUser }), newUser);
      }
    }

    // Fallback when Supabase users table isn't created yet
    const fallbackUser: AuthUser = {
      id: slugId,
      name: displayName,
      email: isEmail ? emailOrName.toLowerCase() : undefined,
      role: "USER",
      provider: "credentials",
    };
    return attachSessionCookie(NextResponse.json({ user: fallbackUser }), fallbackUser);
  } catch {
    return NextResponse.json(
      { error: "INVALID_REQUEST", message: "Unable to process login request." },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
