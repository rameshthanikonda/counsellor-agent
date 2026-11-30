import "server-only";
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

function launch(cmd: string, args: string[]): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { env: guiEnv(), detached: true, stdio: "ignore", cwd: os.homedir() });
      let done = false;
      child.once("error", (e) => {
        if (!done) {
          done = true;
          resolve({ ok: false, error: e.message });
        }
      });
      child.unref();
      setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: true });
        }
      }, 700);
    } catch (e) {
      resolve({ ok: false, error: (e as Error).message });
    }
  });
}

const which = (bin: string) =>
  new Promise<string | null>((r) => execFile(process.platform === "win32" ? "where" : "which", [bin], (err, out) => r(err ? null : out.split("\n")[0].trim() || null)));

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

export async function openTarget(target: string, query?: string): Promise<Record<string, unknown>> {
  const raw = target.trim();
  if (!raw) return { status: "invalid_arguments", note: "Say what to open." };
  const key = ALIAS[raw.toLowerCase()] || raw.toLowerCase();
  // installed apps first ("open spotify" → the app if installed, else the website)
  if (!query && APPS[key]) {
    for (const [cmd, ...args] of APPS[key]) {
      if (cmd === "xdg-open" || (await which(cmd))) {
        const r = await launch(cmd, args);
        if (r.ok) return { status: "opened", app: key };
      }
    }
  }
  const url = resolveUrl(raw, query);
  if (url) {
    const r = await launch(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", [url]);
    return r.ok ? { status: "opened", url } : { status: "failed", note: r.error };
  }
  // a path on disk
  const p = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : path.isAbsolute(raw) ? raw : path.join(WORKSPACE, raw);
  if (existsSync(p)) {
    const r = await launch(process.platform === "darwin" ? "open" : "xdg-open", [p]);
    return r.ok ? { status: "opened", path: p } : { status: "failed", note: r.error };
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
  const full = inWorkspace(rel);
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
  const full = inWorkspace(rel);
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
  ".py": (f) => ["python3", ["-u", f]],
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
    const child = args ? spawn(cmd, args, { cwd: WORKSPACE, env: guiEnv() }) : spawn("bash", ["-lc", cmd], { cwd: WORKSPACE, env: guiEnv() });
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
