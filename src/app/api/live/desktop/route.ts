import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOwner } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/security";
import { desktopEnabled, findFiles, listDir, openInVsCode, openTarget, readFile, runCommand, runFile, writeFile, WORKSPACE } from "@/lib/server/desktop";

export const maxDuration = 150;

const BodySchema = z.object({
  name: z.string().max(40),
  args: z.record(z.string(), z.unknown()).optional().catch({}),
  /** set by the call window only after the user tapped "Allow" for this exact command */
  approved: z.boolean().optional(),
});

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");

/** Same-origin, signed-in, local only: a web page elsewhere can't drive this through the user's browser. */
function guard(req: NextRequest): NextResponse | null {
  const host = req.headers.get("host");
  if (!desktopEnabled(host)) return NextResponse.json({ enabled: false, error: "DESKTOP_OFF", message: "Computer control works only when the app runs on your own computer at localhost." }, { status: 403 });
  const origin = req.headers.get("origin");
  if (req.method !== "GET" && (!origin || new URL(origin).host !== host)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const { user } = resolveOwner(req);
  if (!user || user.provider === "guest") return NextResponse.json({ error: "LOGIN_REQUIRED" }, { status: 401 });
  return null;
}

export async function GET(req: NextRequest) {
  const bad = guard(req);
  if (bad) return NextResponse.json({ enabled: false }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ enabled: true, workspace: WORKSPACE, platform: process.platform }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const bad = guard(req);
  if (bad) return bad;
  const { user } = resolveOwner(req);
  if (!checkRateLimit(`desktop:${user!.id}`, 120, 10 * 60_000).allowed) return NextResponse.json({ result: { status: "rate_limited" } }, { status: 429 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ result: { status: "invalid_arguments" } }, { status: 400 });
  const { name, args = {}, approved } = parsed.data;
  let result: Record<string, unknown>;
  try {
    switch (name) {
      case "computer_open":
        result = await openTarget(str(args.target || args.app || args.url || args.name), str(args.search || args.query) || undefined, str(args.browser) || undefined);
        break;
      case "find_files": {
        const hits = await findFiles(str(args.query || args.name || args.target, 200), 15);
        result = hits.length ? { status: "ok", matches: hits.map((h) => ({ path: h.path, folder: h.dir, modified: new Date(h.modified).toISOString().slice(0, 16) })) } : { status: "none_found" };
        break;
      }
      case "write_file":
        result = await writeFile(str(args.path || args.file || args.filename, 300), str(args.content ?? args.code, 200_000), args.open_in_editor !== false);
        break;
      case "read_file":
        result = await readFile(str(args.path || args.file, 300));
        break;
      case "list_files":
        result = await listDir(str(args.path, 300) || ".");
        break;
      case "open_in_vscode": {
        const p = str(args.path || args.file, 300);
        const r = await openInVsCode(p ? `${WORKSPACE}/${p.replace(/^\/+/, "")}` : undefined);
        result = r.ok ? { status: "opened", workspace: WORKSPACE } : { status: "failed", note: r.error };
        break;
      }
      case "run_file":
        result = await runFile(str(args.path || args.file, 300), str(args.input || args.stdin, 4000) || undefined);
        break;
      case "run_command":
        result = approved ? await runCommand(str(args.command || args.cmd, 2000)) : { status: "needs_approval" };
        break;
      default:
        result = { status: "unknown_tool" };
    }
  } catch (e) {
    result = { status: "failed", note: (e as Error).message.slice(0, 300) };
  }
  return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
}
