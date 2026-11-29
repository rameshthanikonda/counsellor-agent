import "server-only";
import { lookup } from "dns/promises";
import { isIP } from "net";

/**
 * The agent's web reader. Fetches public pages for research and returns clean, readable text.
 *
 * Safety (SSRF): only http(s) on ports 80/443; every hostname — including every redirect hop — is
 * resolved and rejected if any address is private, loopback, link-local, CGNAT, multicast or reserved;
 * no cookies or credentials are sent; 12 s timeout; 2 MB cap; HTML/text only.
 */

export interface PageLink {
  text: string;
  url: string;
}

export interface ReadPage {
  url: string;
  domain: string;
  title: string;
  description: string;
  text: string;
  links: PageLink[];
  fetchedAt: string;
}

export class BrowseError extends Error {
  constructor(public code: "BLOCKED" | "UNREACHABLE" | "UNSUPPORTED" | "TOO_LARGE" | "HTTP", message: string) {
    super(message);
  }
}

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 5;
const UA = "Mozilla/5.0 (compatible; CareerCounsellorResearch/1.0; +reads public pages for learners)";

function privateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast + reserved
  );
}

function privateV6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith("64:ff9b:") || v.startsWith("2001:db8");
}

async function assertPublic(u: URL): Promise<void> {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new BrowseError("BLOCKED", "Only web pages (http/https) can be opened.");
  if (u.username || u.password) throw new BrowseError("BLOCKED", "URLs with credentials are not allowed.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new BrowseError("BLOCKED", "Non-standard ports are not allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new BrowseError("BLOCKED", "Internal addresses are not allowed.");
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new BrowseError("UNREACHABLE", "That site could not be found.");
  for (const a of addrs) {
    if (a.family === 4 ? privateV4(a.address) : privateV6(a.address)) throw new BrowseError("BLOCKED", "That address is not on the public internet.");
  }
}

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

function extract(html: string, base: URL): Omit<ReadPage, "url" | "domain" | "fetchedAt"> {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim()).slice(0, 200);
  const description = decode(
    html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ||
      html.match(/<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']*)["']/i)?.[1] ||
      ""
  ).slice(0, 400);

  const links: PageLink[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = decode(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!text || text.length < 3 || text.length > 120) continue;
    try {
      const href = new URL(m[1], base);
      if (!/^https?:$/.test(href.protocol) || seen.has(href.href)) continue;
      seen.add(href.href);
      links.push({ text, url: href.href });
    } catch {
      // ignore bad hrefs
    }
    if (links.length >= 60) break;
  }

  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|template|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|header|aside)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<(td|th)[^>]*>/gi, " | ")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " ");
  const text = decode(body)
    .split("\n")
    .map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim())
    .filter((l) => l.length > 1)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  return { title, description, text, links };
}

const cache = new Map<string, { at: number; page: ReadPage }>();
const CACHE_MS = 10 * 60_000;

/** Fetch and read a public page (follows redirects safely). */
export async function readPage(rawUrl: string): Promise<ReadPage> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new BrowseError("BLOCKED", "That is not a valid web address.");
  }
  const key = url.href;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.page;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertPublic(url);
      res = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain;q=0.9", "Accept-Language": "en-IN,en;q=0.9" },
        credentials: "omit",
      }).catch(() => {
        throw new BrowseError("UNREACHABLE", "The site did not respond.");
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        url = new URL(res.headers.get("location")!, url);
        continue;
      }
      break;
    }
    if (!res || (res.status >= 300 && res.status < 400)) throw new BrowseError("UNREACHABLE", "Too many redirects.");
    if (!res.ok) throw new BrowseError("HTTP", `The site returned ${res.status}.`);
    const type = res.headers.get("content-type") || "";
    if (/pdf/i.test(type)) throw new BrowseError("UNSUPPORTED", "That link is a PDF; open it directly to read it.");
    if (!/html|text\/plain|xml/i.test(type)) throw new BrowseError("UNSUPPORTED", "That link is not a readable web page.");
    if (Number(res.headers.get("content-length") || 0) > MAX_BYTES) throw new BrowseError("TOO_LARGE", "That page is too large to read.");

    // Stream with a hard byte cap.
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const html = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
    const page: ReadPage = { url: url.href, domain: url.hostname.replace(/^www\./, ""), fetchedAt: new Date().toISOString(), ...extract(html, url) };
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), page });
    return page;
  } catch (err) {
    if (err instanceof BrowseError) throw err;
    if ((err as Error)?.name === "AbortError") throw new BrowseError("UNREACHABLE", "The site took too long to respond.");
    throw new BrowseError("UNREACHABLE", "The page could not be read.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pick the passages most relevant to `focus` (keyword overlap, with numbers and dates boosted),
 * keeping document order so tables and lists stay readable.
 */
export function focusText(text: string, focus: string | undefined, max = 5000): string {
  if (!focus || text.length <= max) return text.slice(0, max);
  const terms = Array.from(new Set(focus.toLowerCase().match(/[a-z0-9]{3,}/g) || []));
  const paras = text.split(/\n+/);
  const scored = paras.map((p, i) => {
    const l = p.toLowerCase();
    let s = 0;
    for (const t of terms) if (l.includes(t)) s += 2;
    if (/\b(20\d\d|\d{1,2}\s?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i.test(p)) s += 1;
    if (/₹|rs\.?\s?\d|\d+%|\blakh|\bfee/i.test(p)) s += 1;
    return { i, p, s };
  });
  const keep = new Set<number>();
  let used = 0;
  for (const x of [...scored].sort((a, b) => b.s - a.s)) {
    if (x.s === 0 || used > max) break;
    for (const j of [x.i - 1, x.i, x.i + 1]) {
      if (j >= 0 && j < paras.length && !keep.has(j)) {
        keep.add(j);
        used += paras[j].length;
      }
    }
  }
  if (!keep.size) return text.slice(0, max);
  return Array.from(keep)
    .sort((a, b) => a - b)
    .map((i) => paras[i])
    .join("\n")
    .slice(0, max);
}

/** Official / high-trust sources first. */
export function sourceRank(url: string): number {
  const h = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  if (/\.(gov|nic)\.in$|\.gov$/.test(h)) return 0;
  if (/\.(ac|edu)\.in$|\.edu$/.test(h)) return 1;
  if (/\.org(\.in)?$/.test(h)) return 2;
  return 3;
}
