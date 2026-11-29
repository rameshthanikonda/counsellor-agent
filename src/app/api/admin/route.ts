import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { modelStatus } from "@/lib/server/llm";
import { feedbackSummary, listReviews, storageBackend } from "@/lib/server/store";

/** Admin overview: storage backend, model availability, review queue and satisfaction KPI. */
export async function GET(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!user || user.role !== "ADMIN") {
    return NextResponse.json({ error: "FORBIDDEN", message: "Admin access required." }, { status: 403 });
  }

  const [reviews, satisfaction] = await Promise.all([listReviews(), feedbackSummary()]);
  let users: unknown[] = [];
  let logs: unknown[] = [];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (storageBackend() === "supabase" && url && key) {
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const [u, l] = await Promise.all([
      sb.from("cc_users").select("id, name, email, role, provider, created_at").order("created_at", { ascending: false }).limit(50),
      sb.from("cc_activity_logs").select("id, user_id, event_type, created_at").order("created_at", { ascending: false }).limit(50),
    ]);
    users = u.data || [];
    logs = l.data || [];
  }

  return NextResponse.json({
    storage: storageBackend(),
    models: modelStatus(),
    reviews: {
      total: reviews.length,
      pending: reviews.filter((r) => r.status === "PENDING_REVIEW").length,
      approved: reviews.filter((r) => r.status === "APPROVED").length,
      changesRequested: reviews.filter((r) => r.status === "CHANGES_REQUESTED").length,
    },
    satisfaction,
    users,
    logs,
  });
}
