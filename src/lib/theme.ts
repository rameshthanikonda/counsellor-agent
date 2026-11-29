"use client";

import { useSyncExternalStore } from "react";

/** Appearance: "system" follows the device; the choice is remembered per browser. */
export type ThemeChoice = "dark" | "light" | "system";
import { THEME_KEY } from "./theme-key";
export { THEME_KEY };

const listeners = new Set<() => void>();

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
}

export function resolveTheme(choice: ThemeChoice): "dark" | "light" {
  if (choice !== "system") return choice;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function apply(choice: ThemeChoice) {
  const t = resolveTheme(choice);
  const el = document.documentElement;
  el.dataset.theme = t;
  el.classList.toggle("dark", t === "dark");
  el.style.colorScheme = t;
}

export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // storage unavailable (private mode): still apply for this visit
  }
  apply(choice);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  const onSystem = () => {
    if (read() === "system") apply("system");
    cb();
  };
  mq?.addEventListener?.("change", onSystem);
  return () => {
    listeners.delete(cb);
    mq?.removeEventListener?.("change", onSystem);
  };
}

/** Current choice and the theme actually shown. Server render assumes dark (the default). */
export function useTheme() {
  const choice = useSyncExternalStore(subscribe, read, () => "dark" as ThemeChoice);
  const resolved = useSyncExternalStore(subscribe, () => resolveTheme(read()), () => "dark" as const);
  return { choice, resolved, setTheme };
}
