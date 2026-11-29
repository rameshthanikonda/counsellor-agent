import "server-only";
import crypto from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { findOptions } from "../matching-engine";
import { CourseOrCareerOption } from "../types";
import { geminiApiKey } from "./llm";
import { getCatalog } from "./repository";

/**
 * Hybrid retrieval over the course & career catalogue.
 *  - Dense: Gemini embeddings (cosine similarity), cached on disk per catalogue content hash.
 *  - Sparse: keyword overlap (works offline and for exact names/exam codes).
 * Final score = 0.7 · dense + 0.3 · sparse. Falls back to sparse only if embeddings are unavailable.
 */

const EMBED_MODEL = () => process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001";
const DIMS = 768;
const CACHE_DIR = () => path.join(process.env.DATA_DIR?.trim() || path.join(/* turbopackIgnore: true */ process.cwd(), ".data"), "index");

interface Index {
  hash: string;
  ids: string[];
  vectors: number[][];
}

let indexPromise: Promise<Index | null> | null = null;
let indexHash = "";
let embedDisabledUntil = 0;
const queryCache = new Map<string, number[]>();

const docText = (o: CourseOrCareerOption) =>
  `${o.title}. ${o.domain}. ${o.highlights} Skills: ${o.keySkills.join(", ")}. Eligibility: ${o.eligibility}. Exams: ${o.entranceExams}. Outlook: ${o.growthOutlook}.`;

async function embed(texts: string[], task: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[][]> {
  const key = geminiApiKey();
  if (!key || Date.now() < embedDisabledUntil) throw new Error("embeddings unavailable");
  const model = EMBED_MODEL();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 90) {
    const batch = texts.slice(i, i + 90);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        requests: batch.map((t) => ({ model: `models/${model}`, content: { parts: [{ text: t }] }, taskType: task, outputDimensionality: DIMS })),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      embedDisabledUntil = Date.now() + (res.status === 429 ? 30 * 60_000 : 5 * 60_000);
      throw new Error(`embedding HTTP ${res.status}`);
    }
    const json = (await res.json()) as { embeddings: { values: number[] }[] };
    out.push(...json.embeddings.map((e) => normalise(e.values)));
  }
  return out;
}

function normalise(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

async function buildIndex(options: CourseOrCareerOption[]): Promise<Index | null> {
  const hash = crypto.createHash("sha256").update(EMBED_MODEL() + JSON.stringify(options.map(docText))).digest("hex").slice(0, 16);
  const file = path.join(/* turbopackIgnore: true */ CACHE_DIR(), `catalog-${hash}.json`);
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as Index;
  } catch {
    // not cached yet
  }
  try {
    const vectors = await embed(options.map(docText), "RETRIEVAL_DOCUMENT");
    const idx: Index = { hash, ids: options.map((o) => o.id), vectors: vectors.map((v) => v.map((x) => Math.round(x * 1e5) / 1e5)) };
    await fs.mkdir(CACHE_DIR(), { recursive: true });
    await fs.writeFile(file, JSON.stringify(idx));
    return idx;
  } catch (err) {
    console.warn("[knowledge] semantic index unavailable, using keyword search:", err instanceof Error ? err.message : err);
    return null;
  }
}

async function getIndex(options: CourseOrCareerOption[]): Promise<Index | null> {
  const hash = crypto.createHash("sha256").update(JSON.stringify(options.map((o) => o.id + o.title + o.highlights))).digest("hex");
  if (!indexPromise || hash !== indexHash) {
    indexHash = hash;
    indexPromise = buildIndex(options);
  }
  const idx = await indexPromise;
  if (!idx) indexPromise = null; // retry later
  return idx;
}

export interface SearchHit {
  option: CourseOrCareerOption;
  score: number;
  mode: "hybrid" | "keyword";
}

export async function searchCatalog(query: string, limit = 6): Promise<SearchHit[]> {
  const { options } = await getCatalog();
  const q = query.trim();
  if (!q) return options.slice(0, limit).map((option) => ({ option, score: 0, mode: "keyword" }));

  const sparse = findOptions(options, q, options.length);
  const sparseRank = new Map(sparse.map((o, i) => [o.id, 1 - i / Math.max(1, sparse.length)]));
  const idx = await getIndex(options);
  if (idx) {
    try {
      let qv = queryCache.get(q.toLowerCase());
      if (!qv) {
        qv = (await embed([q], "RETRIEVAL_QUERY"))[0];
        if (queryCache.size > 500) queryCache.clear();
        queryCache.set(q.toLowerCase(), qv);
      }
      const byId = new Map(options.map((o) => [o.id, o]));
      return idx.ids
        .map((id, i) => ({ option: byId.get(id)!, score: 0.7 * dot(qv!, idx.vectors[i]) + 0.3 * (sparseRank.get(id) || 0), mode: "hybrid" as const }))
        .filter((h) => h.option)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    } catch {
      // fall through to keyword
    }
  }
  return sparse.slice(0, limit).map((option, i) => ({ option, score: 1 - i / Math.max(1, sparse.length), mode: "keyword" }));
}

/** Resolve a free-text course/role name to one catalogue option (exact id/title first, then hybrid search). */
export async function resolveOption(query: string): Promise<CourseOrCareerOption | undefined> {
  const { options } = await getCatalog();
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  const exact = options.find((o) => o.id === q || o.title.toLowerCase() === q) || findOptions(options, q, 1)[0];
  if (exact && (exact.title.toLowerCase().includes(q) || q.includes(exact.title.toLowerCase().split(" ")[0]))) return exact;
  const hits = await searchCatalog(query, 1);
  return hits[0]?.option || exact;
}
