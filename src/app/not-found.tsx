import Link from "next/link";
import type { Metadata } from "next";
import { Compass, MessageSquare, Map as MapIcon, Sparkles } from "lucide-react";
import { BrandLogo } from "@/components/brand/BrandLogo";

export const metadata: Metadata = { title: "Page not found · Career Counsellor" };

/** Custom 404: on brand, explains what happened, and offers the three places people usually want. */
export default function NotFound() {
  return (
    <main className="h-full overflow-y-auto bg-black">
      <div className="min-h-full flex flex-col">
        <header className="px-5 sm:px-8 h-14 flex items-center">
          <Link href="/" aria-label="Career Counsellor home">
            <BrandLogo />
          </Link>
        </header>
        <div className="flex-1 flex items-center justify-center px-5 py-12">
          <div className="w-full max-w-lg text-center animate-fade-up">
            <div className="relative mx-auto w-28 h-28 mb-8" aria-hidden>
              <div className="absolute inset-0 rounded-full border border-zinc-800" />
              <div className="absolute inset-3 rounded-full border border-dashed border-zinc-800 nf-spin" />
              <div className="absolute inset-0 flex items-center justify-center">
                <Compass className="w-11 h-11 text-zinc-300 nf-wobble" strokeWidth={1.4} />
              </div>
            </div>
            <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">Error 404</p>
            <h1 className="mt-3 font-display text-[34px] sm:text-[40px] leading-tight text-zinc-50">This path doesn&apos;t lead anywhere</h1>
            <p className="mt-4 text-[15px] text-zinc-400 leading-relaxed">
              The page you&apos;re looking for was moved, deleted, or never existed. Your chats and progress are safe. Let&apos;s get you back on course.
            </p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
              <Link href="/" className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-zinc-50 text-black text-sm font-medium hover:bg-zinc-200 transition">
                <MessageSquare className="w-4 h-4" /> Back to the counsellor
              </Link>
              <Link href="/?open=journey" className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-900 transition">
                <MapIcon className="w-4 h-4" /> My journey
              </Link>
              <Link href="/?prompt=%2Fassess" className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full border border-zinc-700 text-sm text-zinc-100 hover:bg-zinc-900 transition">
                <Sparkles className="w-4 h-4" /> Take the assessment
              </Link>
            </div>
          </div>
        </div>
        <footer className="px-5 py-6 text-center text-xs text-zinc-600">Career Counsellor · WAECS (WAE Consultancy Services)</footer>
      </div>
    </main>
  );
}
