import { NextResponse } from "next/server";
import { getCatalog } from "@/lib/server/repository";

/** Public course & career catalogue (used by the Scenario Lab, which runs the matching engine in the browser). */
export async function GET() {
  const c = await getCatalog();
  return NextResponse.json(c, { headers: { "Cache-Control": "public, max-age=300" } });
}
