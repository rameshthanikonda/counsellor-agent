#!/usr/bin/env node
/**
 * Database backup: exports every Career Counsellor table (cc_*) from Supabase to one gzipped JSON file.
 *
 *   npm run db:backup                     → backups/cc-backup-YYYYMMDD-HHMMSS.json.gz
 *   BACKUP_PASSPHRASE=… npm run db:backup → …json.gz.enc (AES-256-GCM; required in CI)
 *   npm run db:backup -- --out <dir> --keep 14
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (from the environment or .env.local).
 * Restore with: npm run db:restore -- <file>
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

export const TABLES = ["cc_users", "cc_counselling_sessions", "cc_report_reviews", "cc_feedback", "cc_activity_logs", "cc_memories", "cc_automations", "cc_password_resets", "cc_error_logs"];

export function loadEnv() {
  const env = { ...process.env };
  try {
    for (const line of fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*["']?(.*?)["']?\s*$/);
      if (m && !env[m[1]]) env[m[1]] = m[2];
    }
  } catch {
    // no .env.local (CI): environment only
  }
  return env;
}

export function encrypt(buf, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([Buffer.from("CCBK1"), salt, iv, c.getAuthTag(), body]);
}

export function decrypt(buf, passphrase) {
  if (buf.subarray(0, 5).toString() !== "CCBK1") throw new Error("Not an encrypted Career Counsellor backup.");
  const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49), body = buf.subarray(49);
  const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(passphrase, salt, 32), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
}

async function fetchAll(url, key, table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${url}/rest/v1/${table}?select=*`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Range-Unit": "items", Range: `${from}-${from + 999}` },
    });
    if (r.status === 404) return null; // table not created in this project
    if (!r.ok && r.status !== 206) throw new Error(`${table}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const env = loadEnv();
  const url = (env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const passphrase = (env.BACKUP_PASSPHRASE || "").trim();
  if (process.env.CI && passphrase.length < 12) throw new Error("In CI, BACKUP_PASSPHRASE (12+ characters) is required so backups are encrypted.");

  const out = arg("--out", "backups");
  const keep = Number(arg("--keep", env.BACKUP_KEEP || 14));
  const started = new Date();
  const data = { format: "career-counsellor-backup/1", createdAt: started.toISOString(), project: url.replace(/^https:\/\//, "").split(".")[0], tables: {} };
  for (const t of TABLES) {
    const rows = await fetchAll(url, key, t);
    if (rows === null) {
      console.log(`  ${t.padEnd(26)} (not present, skipped)`);
      continue;
    }
    data.tables[t] = rows;
    console.log(`  ${t.padEnd(26)} ${rows.length} rows`);
  }
  let buf = zlib.gzipSync(Buffer.from(JSON.stringify(data)));
  const stamp = started.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  let name = `cc-backup-${stamp}.json.gz`;
  if (passphrase) {
    buf = encrypt(buf, passphrase);
    name += ".enc";
  }
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  const file = path.join(out, name);
  fs.writeFileSync(file, buf, { mode: 0o600 });
  console.log(`✔ Backup written: ${file} (${(buf.length / 1024).toFixed(1)} KB${passphrase ? ", encrypted" : ""})`);

  const old = fs.readdirSync(out).filter((f) => /^cc-backup-.*\.json\.gz(\.enc)?$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.unlinkSync(path.join(out, f));
  if (old.length) console.log(`  removed ${old.length} older backup(s), keeping the newest ${keep}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error("✖ Backup failed:", e.message);
    process.exit(1);
  });
}
