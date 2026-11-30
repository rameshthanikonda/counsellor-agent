"use client";

/**
 * What the learner is looking at, for the counsellor: the open panel's visible text and its controls.
 * Lets the learner say "explain this" or "set my budget to 8 lakh here" (typed or by voice), and lets the
 * counsellor fill the screen for them (fill_screen tool → uiActions → applyScreenSteps).
 */

export interface ScreenControl {
  id: string;
  label: string;
  type: "text" | "number" | "range" | "select" | "checkbox" | "switch" | "choice" | "date" | "time" | "textarea";
  value: string;
  options?: string[];
  min?: number;
  max?: number;
}

export interface ScreenSnapshot {
  panel: string;
  text: string;
  controls: ScreenControl[];
}

let lastElements = new Map<string, HTMLElement>();

const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();

/** The open panel (topmost modal) — voice mode and the chat itself are never "the screen". */
function topPanel(): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(".fixed.inset-0.z-50")).filter(
    (el) => el.offsetParent !== null || el.getClientRects().length > 0
  );
  return candidates.length ? candidates[candidates.length - 1] : null;
}

function labelFor(el: HTMLElement): string {
  const aria = el.getAttribute("aria-label");
  if (aria) return clean(aria);
  const id = el.getAttribute("id");
  if (id) {
    const l = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`);
    if (l) return clean(l.textContent).slice(0, 60);
  }
  const wrap = el.closest("label");
  if (wrap) return clean(wrap.textContent).slice(0, 60);
  const ph = el.getAttribute("placeholder");
  if (ph) return clean(ph).slice(0, 60);
  const legend = el.closest("fieldset")?.querySelector("legend");
  if (legend) return clean(legend.textContent);
  return "";
}

const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
};

/** Snapshot of the open panel, or null when no panel is open. */
export function captureScreen(panelName: string | null): ScreenSnapshot | null {
  if (typeof document === "undefined" || !panelName) return null;
  const root = topPanel();
  if (!root) return null;
  const controls: ScreenControl[] = [];
  const els = new Map<string, HTMLElement>();
  const add = (el: HTMLElement, c: Omit<ScreenControl, "id">) => {
    if (controls.length >= 40 || !c.label) return;
    const id = `c${controls.length + 1}`;
    controls.push({ id, ...c });
    els.set(id, el);
  };

  root.querySelectorAll<HTMLElement>("input, select, textarea, [role=switch], [role=radio], button").forEach((el) => {
    if (!visible(el)) return;
    const tag = el.tagName.toLowerCase();
    // Disabled fields are still listed (marked), because filling them may first need another control changed.
    if ((el as HTMLButtonElement).disabled && (tag === "button" || el.getAttribute("role"))) return;
    const dis = (el as HTMLInputElement).disabled ? " (disabled)" : "";
    const role = el.getAttribute("role");
    if (tag === "input") {
      const i = el as HTMLInputElement;
      if (["hidden", "password", "file", "submit"].includes(i.type)) return;
      if (i.type === "checkbox") return add(el, { label: labelFor(el) + dis, type: "checkbox", value: i.checked ? "on" : "off" });
      if (i.type === "range") return add(el, { label: labelFor(el) + dis, type: "range", value: i.value, min: Number(i.min), max: Number(i.max) });
      const type = i.type === "number" ? "number" : i.type === "date" ? "date" : i.type === "time" ? "time" : "text";
      return add(el, { label: labelFor(el) + dis, type, value: i.value });
    }
    if (tag === "textarea") return add(el, { label: labelFor(el) + dis, type: "textarea", value: (el as HTMLTextAreaElement).value });
    if (tag === "select") {
      const s = el as HTMLSelectElement;
      return add(el, { label: labelFor(el), type: "select", value: s.options[s.selectedIndex]?.text || s.value, options: Array.from(s.options).map((o) => o.text).slice(0, 20) });
    }
    if (role === "switch") return add(el, { label: labelFor(el) || clean(el.closest("div")?.textContent).slice(0, 60), type: "switch", value: el.getAttribute("aria-checked") === "true" ? "on" : "off" });
    if (role === "radio") {
      const group = el.closest("[role=radiogroup]")?.getAttribute("aria-label") || "";
      return add(el, { label: clean(`${group} ${el.textContent || el.getAttribute("aria-label") || ""}`), type: "choice", value: el.getAttribute("aria-checked") === "true" ? "selected" : "" });
    }
    // Choice chips inside a fieldset (e.g. Scenario Lab stream / interests): pressing them changes the screen.
    if (tag === "button" && el.closest("fieldset")) {
      const legend = clean(el.closest("fieldset")?.querySelector("legend")?.textContent);
      const selected = /emerald-500\/15|coral-500\/15|bg-zinc-100|aria-pressed="true"/.test(el.outerHTML.slice(0, 400));
      return add(el, { label: clean(`${legend}: ${el.textContent}`), type: "choice", value: selected ? "selected" : "" });
    }
  });

  lastElements = els;
  const text = clean(root.innerText).slice(0, 3000);
  return { panel: panelName, text, controls };
}

/** React-friendly value set: uses the native setter so controlled inputs see the change. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const truthy = (v: string) => /^(on|true|yes|1|enable|enabled|check|checked|select|selected)$/i.test(v.trim());

const nextFrame = () => new Promise((r) => setTimeout(r, 80));

/** A disabled field is usually switched off by a nearby checkbox (e.g. "No fixed budget"): untick it first. */
async function enable(el: HTMLElement) {
  if (!(el as HTMLInputElement).disabled) return;
  let scope: HTMLElement | null = el.parentElement;
  for (let i = 0; i < 3 && scope; i++, scope = scope.parentElement) {
    const box = Array.from(scope.querySelectorAll<HTMLInputElement>("input[type=checkbox]")).find((b) => b !== el && b.checked && !b.disabled);
    if (box) {
      box.click();
      await nextFrame();
      return;
    }
  }
}

/** Carries out the counsellor's fill_screen steps on the controls from the last snapshot. Returns how many applied. */
export async function applyScreenSteps(steps: { id: string; value?: string }[]): Promise<number> {
  let done = 0;
  for (const step of steps.slice(0, 20)) {
    const el = lastElements.get(step.id);
    if (!el || !el.isConnected) continue;
    const v = String(step.value ?? "");
    await enable(el);
    try {
      if (el instanceof HTMLInputElement && el.type === "checkbox") {
        if (el.checked !== truthy(v)) el.click();
      } else if (el instanceof HTMLInputElement && el.type === "range") {
        const n = Math.max(Number(el.min || 0), Math.min(Number(el.max || 100), Number(v.replace(/[^\d.]/g, "")) || 0));
        setNativeValue(el, String(n));
      } else if (el instanceof HTMLSelectElement) {
        const opt = Array.from(el.options).find((o) => o.text.toLowerCase() === v.toLowerCase() || o.value.toLowerCase() === v.toLowerCase())
          || Array.from(el.options).find((o) => o.text.toLowerCase().includes(v.toLowerCase()));
        if (opt) setNativeValue(el, opt.value);
        else continue;
      } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        setNativeValue(el, v);
      } else if (el.getAttribute("role") === "switch") {
        if ((el.getAttribute("aria-checked") === "true") !== truthy(v || "on")) el.click();
      } else {
        el.click(); // radio / choice chip / button
      }
      done++;
    } catch {
      // a control that can't be changed is skipped
    }
    await nextFrame(); // let the screen update before the next change
  }
  return done;
}
