import "server-only";
import { promises as fs, statSync } from "fs";
import path from "path";
import { z } from "zod";
import { writableDataDir } from "./paths";
// Built-in copies of every dataset, bundled into the app: hosts that don't ship the /data folder
// (Netlify, Vercel) still have them. When /data exists on disk it wins and hot-reloads on edits.
import bundledApp from "../../../data/app.json";
import bundledCatalog from "../../../data/catalog.json";
import bundledExams from "../../../data/exams.json";
import bundledFunding from "../../../data/funding.json";
import bundledInstrument from "../../../data/assessment-icp-v1.items.json";
import bundledAnswerKey from "../../../data/assessment-icp-v1.key.json";

/**
 * Data repository: every piece of domain content (course catalogue, exam calendar, funding schemes,
 * assessment instrument and its answer key) lives in versioned JSON under /data, never in code.
 * Files are schema-validated on load, cached, hot-reloaded when they change on disk, and can be
 * updated through the admin API with a backup of the previous version.
 */

const DATA_ROOT = () => process.env.DATA_ROOT?.trim() || path.join(/* turbopackIgnore: true */ process.cwd(), "data");
const HISTORY_ROOT = () => path.join(writableDataDir(), "history");

/* ----------------------------- Schemas ----------------------------- */

const Riasec = z.object({ Realistic: z.number(), Investigative: z.number(), Artistic: z.number(), Social: z.number(), Enterprising: z.number(), Conventional: z.number() });
const Aptitude = z.object({ Quantitative: z.number(), Verbal: z.number(), Analytical: z.number(), SpatialTechnical: z.number(), Creative: z.number() });

export const OptionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(3),
  category: z.enum(["UG", "PG", "CAREER"]),
  domain: z.string(),
  providerOrPath: z.string(),
  duration: z.string(),
  feesInrLakhs: z.number().min(0),
  feesDisplay: z.string(),
  eligibility: z.string(),
  eligibleStreams: z.array(z.string()).optional(),
  entranceExams: z.string(),
  medianOutcomeSalaryLpa: z.string(),
  growthOutlook: z.string(),
  riasecVector: Riasec,
  aptitudeWeights: Aptitude,
  keySkills: z.array(z.string()).min(1),
  highlights: z.string(),
});

export const CatalogSchema = z.object({
  version: z.string(),
  reviewedAt: z.string(),
  source: z.string(),
  options: z.array(OptionSchema).min(1).refine((o) => new Set(o.map((x) => x.id)).size === o.length, "Option ids must be unique"),
});

const ExamsSchema = z.object({
  version: z.string(),
  note: z.string(),
  exams: z.array(z.object({ match: z.string(), exam: z.string(), months: z.array(z.number().int().min(1).max(12)).min(1), official: z.string() })),
});

const FundingSchema = z.object({
  version: z.string(),
  note: z.string(),
  schemes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      audience: z.array(z.enum(["UG", "PG", "PROFESSIONAL"])),
      targetMatch: z.string().optional(),
      fitFor: z.string(),
      coverage: z.string(),
      source: z.string(),
    })
  ),
});

const Likert = z.object({ id: z.string(), text: z.string() });
export const InstrumentSchema = z.object({
  instrument: z.object({ id: z.string(), name: z.string(), version: z.string(), licence: z.string() }),
  scales: z.object({ interest: z.array(z.string()).length(5), agree: z.array(z.string()).length(5) }),
  hollandLabels: z.record(z.string(), z.string()),
  interest: z.array(Likert.extend({ scale: z.enum(["Realistic", "Investigative", "Artistic", "Social", "Enterprising", "Conventional"]) })),
  aptitude: z.array(z.object({ id: z.string(), area: z.enum(["Quantitative", "Verbal", "Analytical", "SpatialTechnical"]), question: z.string(), options: z.array(z.string()).min(2) })),
  creative: z.array(Likert),
  personality: z.array(Likert.extend({ trait: z.enum(["Openness", "Conscientiousness", "Extraversion", "Agreeableness", "EmotionalStability"]), reverse: z.boolean() })),
});

const KeySchema = z.object({
  instrumentId: z.string(),
  note: z.string().optional(),
  aptitudeKey: z.record(z.string(), z.number().int().min(0)),
  quality: z.object({ lowDifferentiationSpread: z.number(), minSecondsForCarefulCompletion: z.number() }),
});

export const AppConfigSchema = z.object({
  version: z.string(),
  languages: z.array(z.string()).min(1),
  starters: z.array(z.object({ id: z.string(), title: z.string(), desc: z.string(), icon: z.string(), prompt: z.string() })),
  slashCommands: z.array(z.object({ cmd: z.string().startsWith("/"), desc: z.string() })),
  assessCommandPattern: z.string(),
  automationTemplates: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        desc: z.string(),
        icon: z.string(),
        prompt: z.string().min(20),
        requires: z.enum(["plan", "shortlist", "profile", "exam"]).optional(),
        schedule: z.object({
          freq: z.enum(["daily", "weekly", "monthly", "once"]),
          hour: z.number().int().min(0).max(23),
          minute: z.number().int().min(0).max(59),
          weekday: z.number().int().min(0).max(6).optional(),
          day: z.number().int().min(1).max(28).optional(),
        }),
      })
    )
    .default([]),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
export type Catalog = z.infer<typeof CatalogSchema>;
export type Exams = z.infer<typeof ExamsSchema>;
export type Funding = z.infer<typeof FundingSchema>;
export type Instrument = z.infer<typeof InstrumentSchema>;
export type AnswerKey = z.infer<typeof KeySchema>;

/* ----------------------------- Loader with hot reload ----------------------------- */

const DATASETS = {
  catalog: { file: "catalog.json", schema: CatalogSchema },
  exams: { file: "exams.json", schema: ExamsSchema },
  funding: { file: "funding.json", schema: FundingSchema },
  instrument: { file: "assessment-icp-v1.items.json", schema: InstrumentSchema },
  answerKey: { file: "assessment-icp-v1.key.json", schema: KeySchema },
  app: { file: "app.json", schema: AppConfigSchema },
} as const;
type DatasetName = keyof typeof DATASETS;
const BUNDLED: Record<DatasetName, unknown> = {
  catalog: bundledCatalog,
  exams: bundledExams,
  funding: bundledFunding,
  instrument: bundledInstrument,
  answerKey: bundledAnswerKey,
  app: bundledApp,
};

const cache = new Map<DatasetName, { mtimeMs: number; value: unknown }>();

async function load<T>(name: DatasetName): Promise<T> {
  const { file, schema } = DATASETS[name];
  const full = path.join(/* turbopackIgnore: true */ DATA_ROOT(), file);
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(full).mtimeMs;
  } catch {
    // No /data folder on this host: use the copy built into the app.
    const hit = cache.get(name);
    if (hit && hit.mtimeMs === -1) return hit.value as T;
    const parsed = schema.safeParse(BUNDLED[name]);
    if (!parsed.success) throw new Error(`Built-in dataset ${file} is invalid`);
    cache.set(name, { mtimeMs: -1, value: parsed.data });
    return parsed.data as T;
  }
  const hit = cache.get(name);
  if (hit && hit.mtimeMs === mtimeMs) return hit.value as T;
  const parsed = schema.safeParse(JSON.parse(await fs.readFile(full, "utf8")));
  if (!parsed.success) {
    // Keep serving the last good version rather than breaking the agent on a bad edit.
    if (hit) {
      console.error(`[data] ${file} failed validation; keeping previous version:`, parsed.error.issues.slice(0, 3));
      return hit.value as T;
    }
    throw new Error(`Dataset data/${file} is invalid: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join("; ")}`);
  }
  cache.set(name, { mtimeMs, value: parsed.data });
  return parsed.data as T;
}

export const getCatalog = () => load<Catalog>("catalog");
export const getExams = () => load<Exams>("exams");
export const getFunding = () => load<Funding>("funding");
export const getInstrument = () => load<Instrument>("instrument");
export const getAnswerKey = () => load<AnswerKey>("answerKey");
export const getAppConfig = () => load<AppConfig>("app");

/** Validate and replace the catalogue; the previous file is archived first. Returns the new version. */
export async function replaceCatalog(next: unknown, editor: string): Promise<{ version: string; options: number }> {
  const parsed = CatalogSchema.parse(next);
  const full = path.join(/* turbopackIgnore: true */ DATA_ROOT(), DATASETS.catalog.file);
  await fs.mkdir(HISTORY_ROOT(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.copyFile(full, path.join(/* turbopackIgnore: true */ HISTORY_ROOT(), `catalog.${stamp}.json`)).catch(() => undefined);
  const tmp = `${full}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(parsed, null, 2) + "\n");
  await fs.rename(tmp, full);
  cache.delete("catalog");
  console.info(`[data] catalog replaced by ${editor}: version ${parsed.version}, ${parsed.options.length} options`);
  return { version: parsed.version, options: parsed.options.length };
}
