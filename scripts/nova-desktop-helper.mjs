#!/usr/bin/env node
/**
 * Nova Desktop Helper — lets the hosted Nova site (https://counsellor-agent.netlify.app) use THIS computer:
 * open apps, folders, files and websites, write and run code in ~/Nova-Workspace.
 *
 *   node scripts/nova-desktop-helper.mjs          (Node 22.18+; runs the shared TypeScript core directly)
 *
 * Safety:
 *  - listens on 127.0.0.1 only (not reachable from other machines);
 *  - answers only the Nova site origins below (plus NOVA_ORIGINS);
 *  - every request needs the pairing code printed here, entered once in Nova's call settings;
 *  - shell commands still need a tap on "Allow" in the call window; writes stay inside the workspace.
 */
import http from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runDesktopTool, WORKSPACE } from "../src/lib/server/desktop-core.ts";

const PORT = Number(process.env.NOVA_HELPER_PORT || 47821);
const ORIGINS = new Set([
  "https://counsellor-agent.netlify.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  ...(process.env.NOVA_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
]);

const cfgFile = path.join(os.homedir(), ".nova-desktop-helper.json");
let cfg = {};
try {
  cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, "utf8")) : {};
} catch {
  cfg = {};
}
if (!cfg.code || process.argv.includes("--new-code")) {
  const raw = randomBytes(6).toString("hex").toUpperCase();
  cfg.code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  writeFileSync(cfgFile, JSON.stringify(cfg), { mode: 0o600 });
}

const cors = (req, res) => {
  const origin = req.headers.origin || "";
  if (!ORIGINS.has(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Nova-Code");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
};
const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return send(res, 403, { error: "origin not allowed" });
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }
  const paired = req.headers["x-nova-code"] === cfg.code;
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "GET" && url.pathname === "/health") {
    return send(res, 200, { ok: true, helper: "nova-desktop", paired, ...(paired ? { workspace: WORKSPACE, platform: process.platform } : {}) });
  }
  if (req.method === "POST" && url.pathname === "/tool") {
    if (!paired) return send(res, 401, { result: { status: "not_paired", note: "Enter the pairing code from the helper window in Nova's call settings." } });
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 400_000) return send(res, 413, { result: { status: "too_large" } });
    }
    let j;
    try {
      j = JSON.parse(body);
    } catch {
      return send(res, 400, { result: { status: "invalid_request" } });
    }
    const name = String(j.name || "").slice(0, 40);
    const started = Date.now();
    const result = await runDesktopTool(name, j.args && typeof j.args === "object" ? j.args : {}, j.approved === true);
    console.log(`${new Date().toLocaleTimeString()}  ${name}  ${JSON.stringify(j.args || {}).slice(0, 90)}  → ${result.status} (${Date.now() - started} ms)`);
    return send(res, 200, { result });
  }
  send(res, 404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("\n  Nova Desktop Helper is running.");
  console.log(`  Pairing code:  ${cfg.code}`);
  console.log("  In Nova: Voice → ⚙ settings → paste the code under “This computer”.");
  console.log(`  Workspace for files and code: ${WORKSPACE}`);
  console.log("  Leave this window open while you use Nova. Ctrl+C to stop.\n");
});
server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is busy — is the helper already running?` : e.message);
  process.exit(1);
});
