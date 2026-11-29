import { NextResponse } from "next/server";
import { publicInstrument } from "@/lib/server/assessment";

/** Assessment items for the in-chat card. The answer key is never included. */
export async function GET() {
  return NextResponse.json(await publicInstrument(), { headers: { "Cache-Control": "public, max-age=300" } });
}
