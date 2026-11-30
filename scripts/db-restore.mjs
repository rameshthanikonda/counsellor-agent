#!/usr/bin/env node
/**
 * Restore a backup made by db-backup.mjs into Supabase (rows are upserted by primary key; nothing is deleted).
 *
 *   npm run db:restore -- backups/cc-backup-….json.gz --dry-run     (shows what would be restored)
 *   npm run db:restore -- backups/cc-backup-….json.gz --yes
 *   npm run db:restore -- backups/….json.gz.enc --yes               (needs BACKUP_PASSPHRASE)
 *   npm run db:restore -- <file> --yes --only cc_users,cc_counselling_sessions
 */
import fs from "node:fs";
import zlib from "node:zlib";
import { decrypt, loadEnv, TABLES } from "./db-backup.mjs";

const PK = { default: "id" };

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--") && !/^cc_/.test(a));
  if (!file) throw new Error("Usage: npm run db:restore -- <backup file> [--dry-run | --yes] [--only t1,t2]");
  const env = loadEnv();
  let buf = fs.readFileSync(file);
  if (file.endsWith(".enc")) {
    if (!env.BACKUP_PASSPHRASE) throw new Error("This backup is encrypted: set BACKUP_PASSPHRASE.");
    buf = decrypt(buf, env.BACKUP_PASSPHRASE.trim());
  }
  const data = JSON.parse(zlib.gunzipSync(buf).toString("utf8"));
  if (data.format !== "career-counsellor-backup/1") throw new Error("Unknown backup format.");
  const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
  const tables = TABLES.filter((t) => data.tables[t] && (!only || only.includes(t)));
  console.log(`Backup from ${data.createdAt} (project ${data.project})`);
  for (const t of tables) console.log(`  ${t.padEnd(26)} ${data.tables[t].length} rows`);
  if (args.includes("--dry-run") || !args.includes("--yes")) {
    console.log(args.includes("--dry-run") ? "Dry run: nothing written." : "Add --yes to restore (existing rows with the same id are overwritten; nothing is deleted).");
    return;
  }
  const url = (env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  for (const t of tables) {
    const rows = data.tables[t];
    for (let i = 0; i < rows.length; i += 500) {
      const r = await fetch(`${url}/rest/v1/${t}?on_conflict=${PK[t] || PK.default}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rows.slice(i, i + 500)),
      });
      if (!r.ok) throw new Error(`${t}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
    }
    console.log(`  ✔ ${t} restored`);
  }
  console.log("✔ Restore complete.");
}

main().catch((e) => {
  console.error("✖ Restore failed:", e.message);
  process.exit(1);
});
