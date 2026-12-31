// Sends call transcripts to workflow 2 (each becomes a JD waiting for approval in Slack).
//   npm run send:transcripts            (all files in data/transcripts)
//   node scripts/send-transcripts.mjs data/transcripts/01-brightpath-growth-ghl-specialist.txt
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env.mjs";

loadEnv();
const url = process.env.N8N_ROLE_WEBHOOK_URL, secret = process.env.N8N_WEBHOOK_SECRET;
if (!url || !secret) { console.error("Set N8N_ROLE_WEBHOOK_URL and N8N_WEBHOOK_SECRET in .env first."); process.exit(1); }
const args = process.argv.slice(2);
const files = args.length ? args : fs.readdirSync("data/transcripts").sort().map((f) => path.join("data/transcripts", f));
for (const f of files) {
  const res = await fetch(url, { method: "POST", headers: { "X-AA-Secret": secret, "Content-Type": "application/json" },
    body: JSON.stringify({ file_name: path.basename(f), transcript: fs.readFileSync(f, "utf8") }) });
  const raw = await res.text();
  let j; try { j = JSON.parse(raw); } catch { j = {}; }
  if (!j.ok && !j.duplicate && !j.error) j.error = `HTTP ${res.status}: ${(j.message || raw || "empty answer").slice(0, 300)}`;
  console.log(path.basename(f).padEnd(50), j.duplicate ? "already a role" : j.ok ? `→ "${j.title}" sent to Slack for approval` : "FAILED: " + j.error, (j.warnings || []).length ? `(${j.warnings.length} warning(s))` : "");
}
