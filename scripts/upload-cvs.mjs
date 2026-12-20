// Uploads every CV in a folder to workflow 1, one at a time, and prints what happened to each.
//   npm run upload:cvs                 (data/cvs, uses .env)
//   node scripts/upload-cvs.mjs some/folder --wait 8
// .env: N8N_CV_WEBHOOK_URL, N8N_WEBHOOK_SECRET   (the secret never goes in the browser or the repo)
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env.mjs";

loadEnv();
const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) || "data/cvs";
const waitIdx = args.indexOf("--wait");
const waitSec = waitIdx >= 0 ? Number(args[waitIdx + 1]) : 8; // Gemini free tier: about 10 requests a minute
const url = process.env.N8N_CV_WEBHOOK_URL;
const secret = process.env.N8N_WEBHOOK_SECRET;
if (!url || !secret) { console.error("Set N8N_CV_WEBHOOK_URL and N8N_WEBHOOK_SECRET in .env first (see .env.example)."); process.exit(1); }

const files = fs.readdirSync(dir).filter((f) => /\.(pdf|docx|doc|png|jpe?g|txt)$/i.test(f)).sort();
console.log(`Uploading ${files.length} files from ${dir} to ${url} (${waitSec}s apart)\n`);
const tally = {};
for (const [i, f] of files.entries()) {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(path.join(dir, f))]), f);
  form.append("file_name", f);
  let line;
  try {
    const res = await fetch(url, { method: "POST", headers: { "X-AA-Secret": secret }, body: form });
    const j = await res.json().catch(() => ({ outcome: "error", note: `HTTP ${res.status}` }));
    tally[j.outcome || "error"] = (tally[j.outcome || "error"] || 0) + 1;
    line = `${String(i + 1).padStart(2)}. ${f.padEnd(42)} ${String(j.outcome || "error").padEnd(14)} ${j.person || ""}  ${j.outcome === "new" ? "" : j.note || j.error || ""}`;
  } catch (e) {
    tally.error = (tally.error || 0) + 1;
    line = `${String(i + 1).padStart(2)}. ${f.padEnd(42)} error          ${e.message}`;
  }
  console.log(line);
  if (i < files.length - 1 && waitSec > 0) await new Promise((r) => setTimeout(r, waitSec * 1000));
}
console.log("\nDone:", Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(", "));
