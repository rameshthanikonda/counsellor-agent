import { NextRequest, NextResponse } from "next/server";
import { isSignedInOwner, resolveOwner } from "@/lib/server/auth";
import { deleteMemories, listMemories } from "@/lib/server/store";

/** Learners can see and delete everything the counsellor remembers about them (Settings → Personalization). */
export async function GET(req: NextRequest) {
  const owner = resolveOwner(req);
  if (!isSignedInOwner(owner.id)) return NextResponse.json({ memories: [] });
  const memories = await listMemories(owner.id);
  return NextResponse.json({ memories: memories.map(({ id, text, kind, createdAt }) => ({ id, text, kind, createdAt })) });
}

export async function DELETE(req: NextRequest) {
  const owner = resolveOwner(req);
  if (!isSignedInOwner(owner.id)) return NextResponse.json({ ok: true });
  const id = req.nextUrl.searchParams.get("id") || undefined;
  if (id && !/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "INVALID_ID", message: "That item couldn't be found." }, { status: 400 });
  await deleteMemories(owner.id, id);
  return NextResponse.json({ ok: true });
}
