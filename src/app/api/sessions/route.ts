import { NextRequest, NextResponse } from "next/server";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  logUserActivity,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/server/auth";
import { checkRateLimit, getClientIp, sanitizeText } from "@/lib/server/security";

let serverClient: SupabaseClient | null = null;
let tableUnavailable = false;

function getServerSupabase(): SupabaseClient | null {
  if (tableUnavailable) return null;
  if ((process.env.DATA_BACKEND || "").trim().toLowerCase() !== "supabase") return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  // Server-only key; the public anon key must never be able to read other learners' data.
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;

  if (!serverClient) {
    serverClient = createClient(url, key, { auth: { persistSession: false } });
  }
  return serverClient;
}

function handleSupabaseError(error: { code?: string; message?: string }) {
  if (error.code === "PGRST205" || error.message?.includes("schema cache")) {
    tableUnavailable = true;
    return NextResponse.json({ cloudEnabled: false, sessions: [] });
  }
  return NextResponse.json({ cloudEnabled: false, sessions: [] });
}

function toScopedSessionId(userId: string, rawId: string): string {
  const prefix = `${userId}::`;
  return rawId.startsWith(prefix) ? rawId : `${prefix}${rawId}`;
}

function toPublicSessionId(userId: string, dbId: string): string {
  const prefix = `${userId}::`;
  return dbId.startsWith(prefix) ? dbId.slice(prefix.length) : dbId;
}

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(`sessions-get:${getClientIp(req.headers)}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." }, { status: 429 });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return NextResponse.json({ cloudEnabled: false, sessions: [] });
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const authUser = verifySessionToken(token);
  if (!authUser?.id) {
    // Keep signed-in users' Supabase data strictly private from unauthenticated guests
    return NextResponse.json({ cloudEnabled: true, sessions: [] });
  }

  const { data, error } = await supabase
    .from("cc_counselling_sessions")
    .select("id, title, pinned, messages, session_state, updated_at")
    .eq("user_id", authUser.id)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) return handleSupabaseError(error);

  const sessions = (data || []).map((row) => ({
    id: toPublicSessionId(authUser.id, row.id),
    title: row.title,
    pinned: Boolean(row.pinned),
    messages: row.messages ?? [],
    sessionState: row.session_state ?? { stage: "LEARNER", profile: {} },
    updatedAt: row.updated_at || new Date().toISOString(),
  }));

  return NextResponse.json({ cloudEnabled: true, sessions });
}

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`sessions-post:${getClientIp(req.headers)}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." }, { status: 429 });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return NextResponse.json({ cloudEnabled: false });
  }

  try {
    const body = await req.json();
    const id = sanitizeText(body?.id, 80);
    const title = sanitizeText(body?.title || "Chat", 120);
    if (!id) {
      return NextResponse.json({ error: "INVALID_SESSION_ID", message: "That chat couldn't be found." }, { status: 400 });
    }

    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const authUser = verifySessionToken(token);
    if (!authUser?.id) {
      return NextResponse.json({ cloudEnabled: true, ok: true, skipped: true });
    }

    const scopedId = toScopedSessionId(authUser.id, id);
    const { error } = await supabase.from("cc_counselling_sessions").upsert(
      {
        id: scopedId,
        user_id: authUser.id,
        title,
        pinned: Boolean(body?.pinned),
        messages: Array.isArray(body?.messages) ? body.messages.slice(-100) : [],
        session_state: body?.sessionState || { stage: "LEARNER", profile: {} },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );

    if (error) return handleSupabaseError(error);
    await logUserActivity(authUser.id, "SESSION_SAVED", { sessionId: id, title });
    return NextResponse.json({ cloudEnabled: true, ok: true });
  } catch {
    return NextResponse.json({ error: "INVALID_PAYLOAD", message: "That chat couldn't be saved. Please try again." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const rl = checkRateLimit(`sessions-del:${getClientIp(req.headers)}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many requests. Please wait a minute and try again." }, { status: 429 });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return NextResponse.json({ cloudEnabled: false });
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const authUser = verifySessionToken(token);
  if (!authUser?.id) {
    return NextResponse.json({ cloudEnabled: true, ok: true });
  }

  const id = req.nextUrl.searchParams.get("id");
  const { error } = id
    ? await supabase
        .from("cc_counselling_sessions")
        .delete()
        .eq("user_id", authUser.id)
        .in("id", [toScopedSessionId(authUser.id, id), id])
    : await supabase
        .from("cc_counselling_sessions")
        .delete()
        .eq("user_id", authUser.id);

  if (error) return handleSupabaseError(error);
  return NextResponse.json({ cloudEnabled: true, ok: true });
}
