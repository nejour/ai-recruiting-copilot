// Local preview of the portal, no Vercel needed. Then open http://localhost:3000
//   npm run demo   -> in-memory database filled with a realistic demo state (no accounts at all)
//   npm run dev    -> your real Supabase + n8n (reads .env)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env.mjs";
import { createApi } from "../lib/portal-server.mjs";

loadEnv();
const ROOT = process.cwd();
const PORT = Number(process.env.PORT) || 3000;
let api;
if (process.argv.includes("--demo")) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const { buildDemo, demoN8n } = await import("./demo-data.mjs");
  const db = new PGlite({ extensions: { pgcrypto } });
  console.log("Building the demo database (about 10 seconds)...");
  await buildDemo(db);
  const rpc = async (fn) => (await db.query(`select ${fn}() as d`)).rows[0].d;
  const insert = async (table, row) => (await db.query(`insert into ${table} (score, total, details) values ($1, $2, $3) returning id`, [row.score, row.total, JSON.stringify(row.details)])).rows;
  api = createApi({ db: { rpc, insert }, n8n: demoN8n(db), passcode: "demo", demo: true });
} else api = createApi();

const ROUTES = { "/api/portal": "portal", "/api/ask": "ask", "/api/test-run": "testRun", "/api/upload-cv": "uploadCv", "/api/add-role": "addRole", "/api/cv": "cv" };
const TYPES = { ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".json": "application/json" };
http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  try {
    if (ROUTES[p]) return await api[ROUTES[p]](req, res);
    const file = p === "/" ? "index.html" : /^\/(fonts|data\/cvs|data\/transcripts)\/[^/]+$/.test(p) ? p.slice(1) : null;
    if (file && fs.existsSync(path.join(ROOT, file))) { res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream"); return res.end(fs.readFileSync(path.join(ROOT, file))); }
    res.statusCode = 404; res.end("Not found");
  } catch (e) { console.error(e); res.statusCode = 500; res.end("Server error"); }
}).listen(PORT, () => console.log(`Open http://localhost:${PORT}${process.argv.includes("--demo") ? "  (demo: passcode is \"demo\")" : ""}`));
