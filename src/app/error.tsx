"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { reportClientError } from "@/lib/error-reporter";

/** Friendly recovery screen for any page error (the error is reported automatically). */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    reportClientError(error, { path: typeof location !== "undefined" ? location.pathname : undefined });
  }, [error]);
  return (
    <main className="h-full overflow-y-auto bg-black flex items-center justify-center px-5">
      <div className="max-w-md text-center">
        <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">Something went wrong</p>
        <h1 className="mt-3 font-display text-3xl text-zinc-50">We hit a bump</h1>
        <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
          Your chats and progress are safe. We&apos;ve been notified and are looking into it. Try again, or go back to the counsellor.
        </p>
        <div className="mt-7 flex gap-3 justify-center">
          <button type="button" onClick={() => retry()} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-zinc-50 text-black text-sm font-medium hover:bg-zinc-200 transition cursor-pointer">
            <RotateCcw className="w-4 h-4" /> Try again
          </button>
          <Link href="/" className="px-5 py-2.5 rounded-full border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-900 transition">
            Home
          </Link>
        </div>
      </div>
    </main>
  );
}
