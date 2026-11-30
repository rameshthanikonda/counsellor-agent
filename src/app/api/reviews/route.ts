import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isCounsellor, SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { checkRateLimit, getClientIp, sanitizeText } from "@/lib/server/security";
import { getReview, listReviews, ReviewRecord, saveReview } from "@/lib/server/store";
import { CounsellingReport, SessionState } from "@/lib/types";

/**
 * Human counsellor checkpoint.
 *  POST   learner submits a draft report for review → returns a private status token
 *  GET    ?id=&token=     learner checks status (token required)
 *         ?scope=queue    counsellor lists reviews (COUNSELLOR/ADMIN only)
 *         ?id=            counsellor opens one review
 *  PATCH  counsellor approves or requests changes
 */

const tokenHash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

type StoredReview = ReviewRecord & { tokenHash?: string };

const publicView = (r: StoredReview) => ({
  id: r.id,
  status: r.status,
  submittedAt: r.submittedAt,
  reviewerName: r.reviewerName,
  reviewerNotes: r.reviewerNotes,
  reviewedAt: r.reviewedAt,
  report: r.status === "APPROVED" || r.status === "CHANGES_REQUESTED" ? r.report : undefined,
});

export async function POST(req: NextRequest) {
  const rl = checkRateLimit(`reviews-post:${getClientIp(req.headers)}`, 10, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "RATE_LIMITED", message: "Please wait a minute before resubmitting." }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
  const report = body.report as CounsellingReport | undefined;
  const snapshot = (body.sessionState || {}) as SessionState;
  const sessionId = sanitizeText(body.sessionId, 80);
  if (!report?.reportId || !sessionId || !Array.isArray(report.shortlistedOptions)) {
    return NextResponse.json({ error: "INVALID_REPORT", message: "Generate a report before requesting a review." }, { status: 400 });
  }
  const id = sanitizeText(report.reportId, 60);
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  // Guests' data is never stored: counsellor review (which saves the report) needs a login.
  if (!user || user.provider === "guest") {
    return NextResponse.json(
      { error: "LOGIN_REQUIRED", message: "Please log in to send your report to a counsellor. Without login nothing is saved, so the counsellor could not see it." },
      { status: 401 }
    );
  }

  const existing = (await getReview(id)) as StoredReview | null;
  if (existing && existing.status === "APPROVED") {
    return NextResponse.json({ error: "ALREADY_APPROVED", message: "This report has already been approved. Generate a new report to request another review." }, { status: 409 });
  }

  const token = crypto.randomBytes(24).toString("base64url");
  const now = new Date().toISOString();
  const record: StoredReview = {
    id,
    sessionId,
    userId: user?.id ?? null,
    learnerName: sanitizeText(report.learnerProfile?.name || user?.name || "Learner", 80),
    learnerEmail: user?.email,
    submittedAt: now,
    updatedAt: now,
    status: "PENDING_REVIEW",
    report: { ...report, reviewStatus: "PENDING_REVIEW", humanCheckpointStatus: "Submitted for human counsellor review." },
    sessionSnapshot: {
      profile: snapshot.profile || report.learnerProfile || {},
      psychometricScores: snapshot.psychometricScores,
      shortlistedOptions: snapshot.shortlistedOptions || report.shortlistedOptions,
      actionPlan: snapshot.actionPlan || report.actionPlan,
      reviews: snapshot.reviews,
    },
    learnerNote: sanitizeText(body.learnerNote, 1000) || undefined,
    tokenHash: tokenHash(token),
  };
  await saveReview(record);
  return NextResponse.json({ ok: true, id, status: record.status, token });
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  const id = sp.get("id");
  const token = sp.get("token");

  if (sp.get("scope") === "queue") {
    if (!isCounsellor(user)) return NextResponse.json({ error: "FORBIDDEN", message: "Counsellor access required." }, { status: 403 });
    const status = sp.get("status");
    const all = (await listReviews(status ? { status: status as ReviewRecord["status"] } : {})) as StoredReview[];
    return NextResponse.json({
      reviews: all.map((r) => ({
        id: r.id,
        learnerName: r.learnerName,
        learnerEmail: r.learnerEmail,
        status: r.status,
        submittedAt: r.submittedAt,
        reviewedAt: r.reviewedAt,
        topOption: r.report.shortlistedOptions?.[0]?.title,
        hollandCode: r.report.psychometricScores?.topHollandCode,
        learnerType: r.report.learnerProfile?.learnerType,
      })),
    });
  }

  if (!id) return NextResponse.json({ error: "INVALID_REQUEST", message: "Say which report to open (add ?id=…), or sign in as a counsellor to see the queue." }, { status: 400 });
  const r = (await getReview(id)) as StoredReview | null;
  if (!r) return NextResponse.json({ error: "NOT_FOUND", message: "No review found for this report." }, { status: 404 });

  if (isCounsellor(user)) {
    const { tokenHash: _t, ...rest } = r;
    void _t;
    return NextResponse.json({ review: rest });
  }
  if (!token || !r.tokenHash || tokenHash(token) !== r.tokenHash) {
    return NextResponse.json({ error: "FORBIDDEN", message: "You don't have access to this." }, { status: 403 });
  }
  return NextResponse.json({ review: publicView(r) });
}

export async function PATCH(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!isCounsellor(user)) return NextResponse.json({ error: "FORBIDDEN", message: "Counsellor access required." }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST", message: "That request couldn't be read. Please try again." }, { status: 400 });
  }
  const id = sanitizeText(body.id, 60);
  const status = body.status === "APPROVED" || body.status === "CHANGES_REQUESTED" ? body.status : null;
  if (!id || !status) return NextResponse.json({ error: "INVALID_REQUEST", message: "Provide id and status (APPROVED or CHANGES_REQUESTED)." }, { status: 400 });
  const notes = sanitizeText(body.reviewerNotes, 3000).trim();
  if (status === "CHANGES_REQUESTED" && !notes) {
    return NextResponse.json({ error: "NOTES_REQUIRED", message: "Add notes explaining the changes needed." }, { status: 400 });
  }
  const r = (await getReview(id)) as StoredReview | null;
  if (!r) return NextResponse.json({ error: "NOT_FOUND", message: "That report couldn't be found." }, { status: 404 });

  const now = new Date().toISOString();
  const summary = sanitizeText(body.counsellorSummary, 3000).trim();
  const report: CounsellingReport = {
    ...r.report,
    counsellorSummary: summary || r.report.counsellorSummary,
    reviewStatus: status,
    reviewerName: user!.name,
    reviewerNotes: notes || undefined,
    reviewedAt: now,
    humanCheckpointStatus:
      status === "APPROVED"
        ? `Reviewed and approved by ${user!.name} on ${now.slice(0, 10)}.`
        : `Changes requested by ${user!.name} on ${now.slice(0, 10)}.`,
  };
  const updated: StoredReview = { ...r, status, report, reviewerName: user!.name, reviewerNotes: notes || undefined, reviewedAt: now, updatedAt: now };
  await saveReview(updated);
  return NextResponse.json({ ok: true, status });
}
