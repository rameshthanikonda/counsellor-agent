import { NextResponse } from "next/server";
import { geminiApiKey, geminiApiKeys, mediaAvailable, mediaFailure, modelStatus, ttsModels } from "@/lib/server/llm";
import { storageBackend } from "@/lib/server/store";
import { groqConfigured } from "@/lib/server/groq";

/** Lightweight status endpoint for demos and monitoring (no secrets). */
export async function GET() {
  return NextResponse.json({
    ok: true,
    aiConfigured: Boolean(geminiApiKey()),
    /** How many Gemini keys are configured (primary + backups); never the keys themselves. */
    aiKeys: geminiApiKeys().length,
    backupModel: groqConfigured() ? "groq" : null,
    models: modelStatus().map(({ model, available, retryInSec }) => ({ model, available, retryInSec })),
    voice: { available: mediaAvailable(ttsModels()), note: mediaFailure(ttsModels()) },
    storage: storageBackend(),
    googleSignIn: Boolean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID),
    counsellorLogin: Boolean(process.env.COUNSELLOR_ACCESS_CODE && process.env.COUNSELLOR_ACCESS_CODE.trim().length >= 6),
  });
}
