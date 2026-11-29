import React from "react";

/**
 * Career Counsellor mark: a compass — graphite ring, bright north needle (direction), quiet south needle.
 */
export function BrandMark({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} role="img" aria-label="Career Counsellor">
      <circle cx="16" cy="16" r="13" fill="none" stroke="var(--color-zinc-600)" strokeWidth="2" />
      <path d="M16 5.5 L19.6 16 L12.4 16 Z" fill="var(--color-zinc-100)" />
      <path d="M16 26.5 L19.6 16 L12.4 16 Z" fill="var(--color-zinc-700)" />
      <circle cx="16" cy="16" r="1.9" fill="var(--color-black)" stroke="var(--color-zinc-200)" strokeWidth="1.2" />
    </svg>
  );
}

export function BrandLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <BrandMark size={compact ? 22 : 24} />
      <span className="font-display text-[17px] font-medium tracking-tight text-zinc-100">Career Counsellor</span>
    </span>
  );
}
