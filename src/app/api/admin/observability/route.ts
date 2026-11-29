import { NextRequest, NextResponse } from "next/server";
import { isCounsellor, SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/server/auth";
import { modelStatus } from "@/lib/server/llm";
import { listSecurityEvents, listTraces } from "@/lib/server/store";

/** Agent observability: recent runs (latency, tools, tokens, verifier flags), aggregates and security events. */
export async function GET(req: NextRequest) {
  const user = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!isCounsellor(user)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const traces = await listTraces(200);
  const n = traces.length || 1;
  const sorted = traces.map((t) => t.durationMs).sort((a, b) => a - b);
  const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
  const toolCounts: Record<string, number> = {};
  for (const t of traces) for (const s of t.steps) toolCounts[s.tool] = (toolCounts[s.tool] || 0) + 1;
  return NextResponse.json({
    summary: {
      runs: traces.length,
      p50Ms: pct(0.5),
      p95Ms: pct(0.95),
      limitedModeRate: traces.filter((t) => t.outcome === "limited").length / n,
      verifierFlagRate: traces.filter((t) => t.verifier.length).length / n,
      tokens: traces.reduce((a, t) => ({ prompt: a.prompt + t.tokens.prompt, output: a.output + t.tokens.output }), { prompt: 0, output: 0 }),
      toolCounts,
    },
    models: modelStatus(),
    traces: traces.slice(0, 50),
    security: user!.role === "ADMIN" ? await listSecurityEvents(50) : [],
  });
}
