/**
 * Desktop control core — shared by the app server (src/lib/server/desktop.ts, localhost only) and the
 * stand-alone Nova Desktop Helper (scripts/nova-desktop-helper.mjs) that lets the hosted site use this computer.
 * Plain Node + TypeScript that Node can run directly (no path aliases, no enums).
 */
import { spawn, execFile } from "node:child_process";
import { promises as fs, existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Desktop control for the live voice assistant — only when the app runs on the user's own computer
 * (`npm run dev` / `npm start` on localhost). Never available on a hosted deployment.
 *
 * What it can do: open apps, websites and files; create / read / list files inside one workspace folder
 * (default ~/Nova-Workspace); open that folder or a file in VS Code; run a code file there with a time limit.
 * Shell commands need a tap of approval in the call window (handled in the browser).
 */

export const WORKSPACE = path.resolve(/* turbopackIgnore: true */ process.env.NOVA_WORKSPACE || path.join(/* turbopackIgnore: true */ os.homedir(), "Nova-Workspace"));

/**
 * Desktop tools are on only when this server runs on the user's own machine and is opened at localhost
 * (never on Netlify/Vercel/Lambda). Set NOVA_DESKTOP=0 to switch them off.
 */
export function desktopEnabled(host: string | null): boolean {
  if (process.env.NOVA_DESKTOP === "0") return false;
  if (process.env.NETLIFY || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.K_SERVICE) return false;
  const h = (host || "").replace(/:\d+$/, "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

/** GUI apps need the desktop session's display even if the server was started from a plain shell. */
function guiEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const run = `/run/user/${uid}`;
  if (process.platform === "linux") {
    env.XDG_RUNTIME_DIR ||= run;
    env.DBUS_SESSION_BUS_ADDRESS ||= `unix:path=${run}/bus`;
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      if (existsSync(`${run}/wayland-0`)) env.WAYLAND_DISPLAY = "wayland-0";
      const x = existsSync("/tmp/.X11-unix") ? readdirSync("/tmp/.X11-unix").find((f) => /^X\d+$/.test(f)) : undefined;
      env.DISPLAY = x ? `:${x.slice(1)}` : ":0";
    }
  }
  return env;
}

/** apps Nova opened in this run (name → process ids), so "close it" can close exactly those */
const launched = new Map<string, number[]>();
let lastOpened = "";

function launch(cmd: string, args: string[], tag?: string): Promise<{ ok: boolean; error?: string }> {
  // Windows: everything (URLs, files, folders, apps on the PATH or registered) opens through `start`
  const viaStart = process.platform === "win32" && (cmd === "xdg-open" || cmd === "explorer" || cmd === "open");
  const exe = viaStart ? "cmd.exe" : cmd;
  const argv = viaStart ? ["/c", "start", '""', ...args.map((a) => `"${a}"`)] : args;
  return new Promise((resolve) => {
    try {
      const child = spawn(/* turbopackIgnore: true */ exe, argv, { env: guiEnv(), detached: true, stdio: "ignore", windowsVerbatimArguments: viaStart });
      if (tag && child.pid) {
        launched.set(tag, [...(launched.get(tag) || []), child.pid]);
        lastOpened = tag;
      }
      let done = false;
      child.once("error", (e) => {
        if (!done) {
          done = true;
          resolve({ ok: false, error: e.message });
        }
      });
      child.unref();
      // a missing program fails at once; anything still running after a moment has started
      setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: true });
        }
      }, 250);
    } catch (e) {
      resolve({ ok: false, error: (e as Error).message });
    }
  });
}

const which = (bin: string) =>
  new Promise<string | null>((r) => execFile(process.platform === "win32" ? "where" : "which", [bin], (err, out) => r(err ? null : out.split("\n")[0].trim() || null)));

/** Windows names for the common apps (opened with `start`). */
const WIN_APPS: Record<string, string> = {
  vscode: "code", chrome: "chrome", firefox: "firefox", browser: "https://www.google.com", terminal: "wt", files: "explorer",
  calculator: "calc", "text editor": "notepad", settings: "ms-settings:", spotify: "spotify:", slack: "slack:", discord: "discord:",
  zoom: "zoommtg:", vlc: "vlc", libreoffice: "soffice", writer: "winword", calc: "excel", impress: "powerpnt", camera: "microsoft.windows.camera:",
  "system monitor": "taskmgr",
};

/** Common names people say → launch commands (first one found wins). */
const APPS: Record<string, string[][]> = {
  vscode: [["code"], ["code-insiders"], ["codium"]],
  chrome: [["google-chrome"], ["google-chrome-stable"], ["chromium"], ["chromium-browser"]],
  firefox: [["firefox"]],
  browser: [["xdg-open", "https://www.google.com"]],
  terminal: [["gnome-terminal"], ["konsole"], ["xfce4-terminal"], ["x-terminal-emulator"], ["xterm"]],
  files: [["nautilus"], ["dolphin"], ["thunar"], ["xdg-open", os.homedir()]],
  calculator: [["gnome-calculator"], ["kcalc"], ["galculator"]],
  "text editor": [["gnome-text-editor"], ["gedit"], ["kate"], ["mousepad"]],
  settings: [["gnome-control-center"], ["systemsettings"]],
  spotify: [["spotify"]],
  slack: [["slack"]],
  discord: [["discord"]],
  zoom: [["zoom"]],
  vlc: [["vlc"]],
  libreoffice: [["libreoffice"]],
  writer: [["libreoffice", "--writer"]],
  calc: [["libreoffice", "--calc"]],
  impress: [["libreoffice", "--impress"]],
  camera: [["cheese"], ["snapshot"]],
  "system monitor": [["gnome-system-monitor"]],
};
const ALIAS: Record<string, string> = {
  "vs code": "vscode", "visual studio code": "vscode", code: "vscode", "google chrome": "chrome", chromium: "chrome",
  "mozilla firefox": "firefox", "file manager": "files", "files app": "files", explorer: "files", "file explorer": "files", nautilus: "files",
  "command line": "terminal", shell: "terminal", console: "terminal", calc: "calculator", notepad: "text editor", gedit: "text editor", editor: "text editor",
  "system settings": "settings", word: "writer", excel: "calc", powerpoint: "impress", "task manager": "system monitor",
};
const SITES: Record<string, string> = {
  youtube: "https://www.youtube.com", gmail: "https://mail.google.com", google: "https://www.google.com", maps: "https://maps.google.com",
  "google maps": "https://maps.google.com", github: "https://github.com", linkedin: "https://www.linkedin.com", whatsapp: "https://web.whatsapp.com",
  "whatsapp web": "https://web.whatsapp.com", instagram: "https://www.instagram.com", facebook: "https://www.facebook.com", twitter: "https://x.com",
  x: "https://x.com", netflix: "https://www.netflix.com", amazon: "https://www.amazon.in", flipkart: "https://www.flipkart.com", chatgpt: "https://chatgpt.com",
  claude: "https://claude.ai", wikipedia: "https://www.wikipedia.org", "google drive": "https://drive.google.com", drive: "https://drive.google.com",
  "google docs": "https://docs.google.com", "google meet": "https://meet.google.com", outlook: "https://outlook.live.com", reddit: "https://www.reddit.com",
  "stack overflow": "https://stackoverflow.com", leetcode: "https://leetcode.com", spotify: "https://open.spotify.com",
};

/** Resolve "youtube", "youtube.com", a search, or a full URL to a URL (or null if it isn't a website). */
export function resolveUrl(target: string, query?: string): string | null {
  const t = target.trim().toLowerCase().replace(/^open\s+/, "");
  if (query) {
    const q = encodeURIComponent(query.trim());
    if (/youtube/.test(t)) return `https://www.youtube.com/results?search_query=${q}`;
    if (/amazon/.test(t)) return `https://www.amazon.in/s?k=${q}`;
    if (/flipkart/.test(t)) return `https://www.flipkart.com/search?q=${q}`;
    if (/maps/.test(t)) return `https://www.google.com/maps/search/${q}`;
    if (/wikipedia/.test(t)) return `https://en.wikipedia.org/w/index.php?search=${q}`;
    if (/github/.test(t)) return `https://github.com/search?q=${q}`;
    if (/spotify/.test(t)) return `https://open.spotify.com/search/${q}`;
    return `https://www.google.com/search?q=${q}`;
  }
  if (/^https?:\/\//.test(target.trim())) return target.trim();
  if (SITES[t]) return SITES[t];
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(t)) return `https://${t}`;
  return null;
}

const HOME = os.homedir();
/** "downloads", "my documents folder", "desktop"… → the real folder (XDG names, English and common variants). */
function knownFolder(name: string): string | null {
  const n = name.toLowerCase().replace(/\b(my|the|folder|directory|dir)\b/g, "").trim();
  const map: Record<string, string> = {
    home: HOME, "home folder": HOME, downloads: "Downloads", download: "Downloads", documents: "Documents", docs: "Documents", document: "Documents",
    desktop: "Desktop", pictures: "Pictures", photos: "Pictures", images: "Pictures", music: "Music", songs: "Music", videos: "Videos", movies: "Videos",
    templates: "Templates", public: "Public", workspace: WORKSPACE, "nova workspace": WORKSPACE, screenshots: "Pictures/Screenshots",
  };
  const v = map[n];
  if (!v) return null;
  const full = path.isAbsolute(v) ? v : path.join(/* turbopackIgnore: true */ HOME, v);
  return existsSync(full) ? full : null;
}

const SKIP_DIRS = new Set(["node_modules", ".git", ".cache", "snap", ".local", ".npm", ".cargo", ".rustup", ".venv", "venv", "__pycache__", ".next", "dist", "build", ".mozilla", ".config", "proc"]);

/** Find files or folders under the home folder whose name contains all the words (newest first). */
export async function findFiles(query: string, limit = 20): Promise<{ path: string; dir: boolean; modified: number }[]> {
  const words = query
    .toLowerCase()
    .replace(/\b(file|folder|my|the|called|named|document)\b/g, " ")
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (!words.length) return [];
  const out: { path: string; dir: boolean; modified: number }[] = [];
  const deadline = Date.now() + 4000;
  const queue: { dir: string; depth: number }[] = [{ dir: HOME, depth: 0 }];
  let seen = 0;
  while (queue.length && Date.now() < deadline && seen < 60_000) {
    const { dir, depth } = queue.shift()!;
    let items: import("node:fs").Dirent[] = [];
    try {
      items = await fs.readdir(/* turbopackIgnore: true */ dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const it of items) {
      seen++;
      if (it.name.startsWith(".")) continue;
      const full = path.join(/* turbopackIgnore: true */ dir, it.name);
      const nm = it.name.toLowerCase().replace(/[_-]+/g, " ");
      if (words.every((w) => nm.includes(w))) {
        let modified = 0;
        try {
          modified = (await fs.stat(/* turbopackIgnore: true */ full)).mtimeMs;
        } catch {
          // ignore
        }
        out.push({ path: full, dir: it.isDirectory(), modified });
      }
      if (it.isDirectory() && depth < 7 && !SKIP_DIRS.has(it.name)) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  // exact-name matches first, then newest
  const exact = (p: string) => (path.basename(p).toLowerCase().replace(/\.[^.]+$/, "") === words.join(" ") ? 1 : 0);
  return out.sort((a, b) => exact(b.path) - exact(a.path) || b.modified - a.modified).slice(0, limit);
}

/** Find an installed desktop app by its menu name (Linux .desktop files). */
function findDesktopEntry(name: string): string | null {
  const dirs = ["/usr/share/applications", "/var/lib/snapd/desktop/applications", path.join(os.homedir(), ".local/share/applications"), "/var/lib/flatpak/exports/share/applications"];
  const want = name.toLowerCase();
  let best: { id: string; score: number } | null = null;
  for (const dir of dirs) {
    let files: string[] = [];
    try {
      files = readdirSync(/* turbopackIgnore: true */ dir).filter((f) => f.endsWith(".desktop"));
    } catch {
      continue;
    }
    for (const f of files) {
      let txt = "";
      try {
        const file = path.join(/* turbopackIgnore: true */ dir, f);
        txt = readFileSync(/* turbopackIgnore: true */ file, "utf8");
      } catch {
        continue;
      }
      if (/^NoDisplay=true/m.test(txt)) continue;
      const nm = (/^Name=(.+)$/m.exec(txt)?.[1] || "").toLowerCase();
      const score = nm === want ? 3 : nm.startsWith(want) ? 2 : nm.includes(want) || f.toLowerCase().includes(want.replace(/\s+/g, "")) ? 1 : 0;
      if (score && (!best || score > best.score)) best = { id: f.replace(/\.desktop$/, ""), score };
    }
  }
  return best?.id || null;
}

const BROWSERS: Record<string, string[]> = process.platform === "win32" ? { chrome: ["chrome"], firefox: ["firefox"], edge: ["msedge"], brave: ["brave"] } : {
  chrome: ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"],
  firefox: ["firefox"],
  edge: ["microsoft-edge", "microsoft-edge-stable"],
  brave: ["brave-browser", "brave"],
};

async function inBrowser(name: string, url: string): Promise<Record<string, unknown> | null> {
  if (process.platform === "win32") {
    const exe = (BROWSERS[name] || [])[0];
    if (!exe) return null;
    const r = await launch("xdg-open", [exe, url].join(" ").split(" ").slice(0, 1).concat([url]));
    return r.ok ? { status: "opened", url, browser: name } : null;
  }
  for (const bin of BROWSERS[name] || []) {
    if (await which(bin)) {
      const r = await launch(bin, name === "firefox" ? ["--new-tab", url] : [url]);
      if (r.ok) return { status: "opened", url, browser: name };
    }
  }
  return null;
}

export async function openTarget(target: string, query?: string, browser?: string): Promise<Record<string, unknown>> {
  let raw = target.trim();
  if (!raw) return { status: "invalid_arguments", note: "Say what to open." };
  // "youtube in chrome", "a new tab in firefox", "chrome new tab"
  const inB = /\b(?:in|on|with|using)\s+(google chrome|chrome|chromium|firefox|edge|brave)\b/i.exec(raw);
  let want = (browser || inB?.[1] || "").toLowerCase().replace("google ", "").replace("chromium", "chrome");
  if (inB) raw = raw.replace(inB[0], "").trim();
  if (/\bnew (tab|window)\b/i.test(raw)) {
    const b = /firefox/i.test(raw) ? "firefox" : /edge/i.test(raw) ? "edge" : /brave/i.test(raw) ? "brave" : "chrome";
    want ||= b;
    raw = raw.replace(/\b(google chrome|chrome|firefox|edge|brave)?\s*new (tab|window)\b/i, "").trim() || "google";
  }
  if (want) {
    const url = resolveUrl(raw, query) || `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
    const r = await inBrowser(want, url);
    if (r) return r;
  }
  const key = ALIAS[raw.toLowerCase()] || raw.toLowerCase();
  // installed apps first ("open spotify" → the app if installed, else the website)
  if (!query && process.platform === "win32" && WIN_APPS[key]) {
    const r = await launch("xdg-open", [WIN_APPS[key]], key);
    if (r.ok) return { status: "opened", app: key };
  }
  if (!query && APPS[key] && process.platform !== "win32") {
    for (const [cmd, ...args] of APPS[key]) {
      if (cmd === "xdg-open" || (await which(cmd))) {
        const r = await launch(cmd, args, key);
        if (r.ok) return { status: "opened", app: key };
      }
    }
  }
  const url = resolveUrl(raw, query);
  if (url) {
    const r = await launch(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", [url]);
    return r.ok ? { status: "opened", url } : { status: "failed", note: r.error };
  }
  // a folder people name ("downloads", "my documents") or a path on disk
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  const folder = knownFolder(raw);
  const p = folder || (raw.startsWith("~") ? path.join(/* turbopackIgnore: true */ HOME, raw.slice(1)) : path.isAbsolute(raw) ? raw : path.join(/* turbopackIgnore: true */ WORKSPACE, raw));
  if (existsSync(p)) {
    const r = await launch(opener, [p]);
    return r.ok ? { status: "opened", path: p } : { status: "failed", note: r.error };
  }
  // a file or folder somewhere in their home folder, by name ("open my resume", "open budget.xlsx")
  if (!APPS[key] && raw.length > 2) {
    const hits = await findFiles(raw, 5);
    if (hits.length === 1 || (hits.length && path.basename(hits[0].path).toLowerCase().startsWith(raw.toLowerCase()))) {
      const r = await launch(opener, [hits[0].path]);
      if (r.ok) return { status: "opened", path: hits[0].path, otherMatches: hits.slice(1).map((h) => h.path) };
    } else if (hits.length > 1) {
      return { status: "several_matches", matches: hits.map((h) => h.path), note: "Ask which one to open (say the folder or name), then call computer_open with the full path." };
    }
  }
  // any other installed app by its menu name
  if (process.platform === "linux") {
    const id = findDesktopEntry(raw);
    if (id) {
      const r = await launch("gtk-launch", [id]);
      if (r.ok) return { status: "opened", app: id };
    }
    const bin = await which(raw.toLowerCase().replace(/\s+/g, "-"));
    if (bin) {
      const r = await launch(bin, []);
      if (r.ok) return { status: "opened", app: raw };
    }
  } else if (process.platform === "darwin") {
    const r = await launch("open", ["-a", raw]);
    if (r.ok) return { status: "opened", app: raw };
  }
  return { status: "not_found", note: `No app or website called "${raw}" was found on this computer. Ask which one they mean, or offer a Google search.` };
}

const BROWSER_KEYS = new Set(["chrome", "firefox", "browser", "edge", "brave"]);
/** Process names to close an app that Nova didn't open itself (never terminals or browsers). */
const CLOSE_BY_NAME: Record<string, string[]> = {
  vscode: ["code", "code-insiders", "codium"], calculator: ["gnome-calculator", "kcalc", "galculator"], files: ["nautilus", "dolphin", "thunar"],
  "text editor": ["gnome-text-editor", "gedit", "kate", "mousepad"], settings: ["gnome-control-center"], spotify: ["spotify"], vlc: ["vlc"],
  slack: ["slack"], discord: ["Discord", "discord"], zoom: ["zoom"], "system monitor": ["gnome-system-monitor"], camera: ["cheese", "snapshot"],
  libreoffice: ["soffice.bin"], writer: ["soffice.bin"], calc: ["soffice.bin"], impress: ["soffice.bin"],
};

/** Close an app ("close vs code", "close it" = the last thing Nova opened). */
export async function closeApp(target: string): Promise<Record<string, unknown>> {
  let key = (ALIAS[target.trim().toLowerCase()] || target.trim().toLowerCase()).replace(/^(the|my)\s+/, "");
  if (!key || /^(it|that|this|the app|the window|that app)$/.test(key)) key = lastOpened;
  if (!key) return { status: "nothing_to_close", note: "Ask which app to close." };
  if (BROWSER_KEYS.has(key) || /chrome|firefox|browser|edge|brave|tab/.test(key))
    return { status: "not_closed", note: "Nova runs inside the browser, so closing the browser would end this conversation. Tell them to close the tab with Ctrl+W (or the × on the tab)." };
  if (/terminal|console|shell/.test(key)) return { status: "not_closed", note: "Terminals may be running Nova itself, so they aren't closed automatically. Ask them to close it." };
  let closed = 0;
  for (const pid of launched.get(key) || []) {
    try {
      process.kill(-pid, "SIGTERM"); // the whole app (it was started in its own process group)
      closed++;
    } catch {
      try {
        process.kill(pid, "SIGTERM");
        closed++;
      } catch {
        // already gone
      }
    }
  }
  launched.delete(key);
  if (!closed && process.platform === "win32") {
    const exe: Record<string, string> = { vscode: "Code.exe", calculator: "CalculatorApp.exe", "text editor": "notepad.exe", files: "explorer.exe", spotify: "Spotify.exe", vlc: "vlc.exe", slack: "slack.exe", zoom: "Zoom.exe", writer: "WINWORD.EXE", calc: "EXCEL.EXE", impress: "POWERPNT.EXE" };
    if (exe[key] && key !== "files") {
      const ok = await new Promise<boolean>((r) => execFile("taskkill", ["/IM", exe[key]], (err) => r(!err)));
      if (ok) closed++;
    }
  }
  if (!closed && process.platform !== "win32") {
    for (const name of CLOSE_BY_NAME[key] || []) {
      const ok = await new Promise<boolean>((r) => execFile("pkill", ["-x", name], (err) => r(!err)));
      if (ok) closed++;
    }
  }
  if (lastOpened === key) lastOpened = "";
  return closed ? { status: "closed", app: key } : { status: "not_running", note: `${key} doesn't seem to be open.` };
}

/** Paths are always inside the workspace — "../" and absolute paths elsewhere are refused. */
function inWorkspace(rel: string): string | null {
  const clean = rel.replace(/^~\/?Nova-Workspace\/?/i, "").replace(/^\/+/, "");
  const full = path.resolve(WORKSPACE, clean || ".");
  return full === WORKSPACE || full.startsWith(WORKSPACE + path.sep) ? full : null;
}

export async function writeFile(rel: string, content: string, openInEditor: boolean): Promise<Record<string, unknown>> {
  const full = inWorkspace(rel);
  if (!full || full === WORKSPACE) return { status: "invalid_arguments", note: "Use a file name inside the workspace, like hello.py or project/app.js." };
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, "utf8");
  let opened = false;
  if (openInEditor) opened = (await openInVsCode(full)).ok;
  return { status: "written", path: full, bytes: Buffer.byteLength(content), openedInEditor: opened };
}

export async function readFile(rel: string): Promise<Record<string, unknown>> {
  const abs = rel.startsWith("~") ? path.join(HOME, rel.slice(1)) : rel;
  const full = path.isAbsolute(abs) && path.resolve(abs).startsWith(HOME + path.sep) ? path.resolve(abs) : inWorkspace(rel);
  if (!full) return { status: "invalid_arguments", note: "That path is outside the workspace." };
  try {
    const st = await fs.stat(full);
    if (st.isDirectory()) return listDir(rel);
    const txt = await fs.readFile(full, "utf8");
    return { status: "ok", path: full, content: txt.slice(0, 6000), truncated: txt.length > 6000 };
  } catch {
    return { status: "not_found", path: full };
  }
}

export async function listDir(rel = "."): Promise<Record<string, unknown>> {
  const abs = rel.startsWith("~") ? path.join(HOME, rel.slice(1)) : rel;
  const full = knownFolder(rel) || (path.isAbsolute(abs) && (path.resolve(abs) + path.sep).startsWith(HOME + path.sep) ? path.resolve(abs) : inWorkspace(rel));
  if (!full) return { status: "invalid_arguments", note: "That path is outside the workspace." };
  await fs.mkdir(WORKSPACE, { recursive: true });
  try {
    const items = await fs.readdir(full, { withFileTypes: true });
    return { status: "ok", path: full, entries: items.slice(0, 200).map((d) => (d.isDirectory() ? d.name + "/" : d.name)) };
  } catch {
    return { status: "not_found", path: full };
  }
}

export async function openInVsCode(target?: string): Promise<{ ok: boolean; error?: string }> {
  await fs.mkdir(WORKSPACE, { recursive: true });
  for (const bin of ["code", "code-insiders", "codium"]) {
    if (await which(bin)) return launch(bin, target && target !== WORKSPACE ? [WORKSPACE, target] : [WORKSPACE]);
  }
  return { ok: false, error: "VS Code isn't installed." };
}

const RUNNERS: Record<string, (f: string) => [string, string[]] | string> = {
  ".py": (f) => [process.platform === "win32" ? "python" : "python3", ["-u", f]],
  ".js": (f) => ["node", [f]],
  ".mjs": (f) => ["node", [f]],
  ".ts": (f) => ["npx", ["--yes", "tsx", f]],
  ".sh": (f) => ["bash", [f]],
  ".rb": (f) => ["ruby", [f]],
  ".php": (f) => ["php", [f]],
  ".go": (f) => ["go", ["run", f]],
  ".java": (f) => ["java", [f]],
  ".c": (f) => `gcc ${JSON.stringify(f)} -o /tmp/nova_c_out -lm && /tmp/nova_c_out`,
  ".cpp": (f) => `g++ ${JSON.stringify(f)} -o /tmp/nova_cpp_out && /tmp/nova_cpp_out`,
  ".rs": (f) => `rustc ${JSON.stringify(f)} -o /tmp/nova_rs_out && /tmp/nova_rs_out`,
};

function exec(cmd: string, args: string[] | null, timeoutMs: number, stdin?: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const started = Date.now();
    const shell = process.platform === "win32" ? spawn("cmd.exe", ["/d", "/s", "/c", cmd], { cwd: WORKSPACE, env: guiEnv() }) : null;
    const child = args ? spawn(cmd, args, { cwd: WORKSPACE, env: guiEnv() }) : shell || spawn("bash", ["-lc", cmd], { cwd: WORKSPACE, env: guiEnv() });
    let out = "";
    let err = "";
    const cap = (s: string, d: Buffer) => (s.length < 20_000 ? s + d.toString() : s);
    child.stdout.on("data", (d: Buffer) => (out = cap(out, d)));
    child.stderr.on("data", (d: Buffer) => (err = cap(err, d)));
    if (stdin) child.stdin.write(stdin);
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ status: "failed", note: e.message });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        status: signal === "SIGKILL" ? "timed_out" : code === 0 ? "ok" : "error",
        exitCode: code,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        stdout: out.slice(-3000),
        stderr: err.slice(-2000),
      });
    });
  });
}

export async function runFile(rel: string, stdin?: string): Promise<Record<string, unknown>> {
  const full = inWorkspace(rel);
  if (!full || !existsSync(full)) return { status: "not_found", note: "Create the file first with write_file." };
  const r = RUNNERS[path.extname(full).toLowerCase()];
  if (!r) return { status: "unsupported", note: "I can run .py, .js, .ts, .sh, .rb, .php, .go, .java, .c, .cpp and .rs files." };
  const spec = r(full);
  return typeof spec === "string" ? exec(spec, null, 60_000, stdin) : exec(spec[0], spec[1], 60_000, stdin);
}

/** A shell command in the workspace (the browser asks the user to approve it first). */
export async function runCommand(command: string): Promise<Record<string, unknown>> {
  await fs.mkdir(WORKSPACE, { recursive: true });
  return exec(command, null, 120_000);
}

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");
/** the speech model names the file argument loosely: path, file, file_path, filename, filepath, name… */
const pathArg = (a: Record<string, unknown>) => str(a.path || a.file || a.file_path || a.filepath || a.filename || a.file_name || a.name || a.target, 300);

/** One desktop tool call from the voice assistant (args shaped loosely by the speech model). */
export async function runDesktopTool(name: string, args: Record<string, unknown>, approved: boolean): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case "computer_open":
        return await openTarget(str(args.target || args.app || args.url || args.name), str(args.search || args.query) || undefined, str(args.browser) || undefined);
      case "close_app":
        return await closeApp(str(args.target || args.app || args.name));
      case "find_files": {
        const hits = await findFiles(str(args.query || args.name || args.target, 200), 15);
        return hits.length ? { status: "ok", matches: hits.map((h) => ({ path: h.path, folder: h.dir, modified: new Date(h.modified).toISOString().slice(0, 16) })) } : { status: "none_found" };
      }
      case "write_file":
        return await writeFile(pathArg(args), str(args.content ?? args.code ?? args.text, 200_000), args.open_in_editor !== false);
      case "read_file":
        return await readFile(pathArg(args));
      case "list_files":
        return await listDir(str(args.path || args.folder || args.dir || args.directory, 300) || ".");
      case "open_in_vscode": {
        const p = pathArg(args);
        const r = await openInVsCode(p ? path.join(WORKSPACE, p.replace(/^\/+/, "")) : undefined);
        return r.ok ? { status: "opened", workspace: WORKSPACE } : { status: "failed", note: r.error };
      }
      case "run_file":
        return await runFile(pathArg(args), str(args.input || args.stdin, 4000) || undefined);
      case "run_command":
        return approved ? await runCommand(str(args.command || args.cmd, 2000)) : { status: "needs_approval" };
      default:
        return { status: "unknown_tool" };
    }
  } catch (e) {
    return { status: "failed", note: (e as Error).message.slice(0, 300) };
  }
}
