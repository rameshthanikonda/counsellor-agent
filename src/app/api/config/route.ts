import { NextResponse } from "next/server";
import { getAppConfig } from "@/lib/server/repository";

/** Product configuration (languages, starters, slash commands) — served from data, not code. */
export async function GET() {
  const { version, languages, starters, slashCommands } = await getAppConfig();
  return NextResponse.json({ version, languages, starters, slashCommands }, { headers: { "Cache-Control": "public, max-age=300" } });
}
