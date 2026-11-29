import { THEME_KEY } from "./theme-key";

/** Runs before first paint (inline in <head>) so the page never flashes the wrong theme. */
export const THEME_BOOT_SCRIPT = `(function(){try{var c=localStorage.getItem("${THEME_KEY}")||"dark";var t=c==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):(c==="light"?"light":"dark");var e=document.documentElement;e.dataset.theme=t;e.classList.toggle("dark",t==="dark");e.style.colorScheme=t;}catch(_){}})();`;
