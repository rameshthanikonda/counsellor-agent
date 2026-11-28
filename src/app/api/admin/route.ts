import { NextRequest, NextResponse } from "next/server";
import {
  getAdminSupabase,
  markUsersTableUnavailable,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth";

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = verifySessionToken(token);

  if (!user || user.role !== "ADMIN") {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "Admin access required." },
      { status: 403 }
    );
  }

  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json({
      cloudEnabled: false,
      users: [],
      sessions: [],
      logs: [],
    });
  }

  const [usersRes, sessionsRes, logsRes] = await Promise.all([
    supabase
      .from("users")
      .select("id, name, email, role, provider, created_at")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("counselling_sessions")
      .select("id, user_id, title, pinned, updated_at")
      .order("updated_at", { ascending: false })
      .limit(30),
    supabase
      .from("user_activity_logs")
      .select("id, user_id, event_type, details, created_at")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  if (
    usersRes.error?.code === "PGRST205" ||
    sessionsRes.error?.code === "PGRST205" ||
    logsRes.error?.code === "PGRST205"
  ) {
    markUsersTableUnavailable();
    return NextResponse.json({
      cloudEnabled: false,
      users: [],
      sessions: [],
      logs: [],
    });
  }

  return NextResponse.json({
    cloudEnabled: true,
    users: usersRes.data || [],
    sessions: sessionsRes.data || [],
    logs: logsRes.data || [],
  });
}
