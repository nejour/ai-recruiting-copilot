// Server side of the portal (Vercel functions). Keys stay here, never in the browser:
// SUPABASE_SERVICE_KEY, N8N_WEBHOOK_SECRET, PORTAL_PASSCODE.
// Everything needs the recruiter passcode: reading the portal (header X-Portal-Passcode)
// and anything that changes something (upload a CV, add a role, run the test, ask).
import fs from "node:fs";
import path from "node:path";
import { gradeRun } from "./testrun.mjs";

const ROOT = process.cwd();
export const TEST = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "test-questions.json"), "utf8"));
export const REPO_CVS = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", "cvs-index.json"), "utf8")); } catch (e) { return []; } })();
export const SAMPLES = fs.readdirSync(path.join(ROOT, "data", "transcripts")).filter((f) => f.endsWith(".txt")).sort()
  .map((f) => ({ file_name: f, transcript: fs.readFileSync(path.join(ROOT, "data", "transcripts", f), "utf8") }));

export function supabase(url, key) {
  const base = String(url || "").replace(/\/$/, "");
  // Legacy service_role key (a JWT, "eyJ…") goes in both headers; a new secret key ("sb_secret_…") only as apikey.
  const h = { apikey: key, "Content-Type": "application/json", Accept: "application/json" };
  if (!String(key || "").startsWith("sb_")) h.Authorization = `Bearer ${key}`;
  return {
    rpc: async (fn, args = {}) => {
      const r = await fetch(`${base}/rest/v1/rpc/${fn}`, { method: "POST", headers: h, body: JSON.stringify(args) });
      if (!r.ok) throw new Error(`database answered HTTP ${r.status}`);
      return r.json();
    },
    insert: async (table, row) => {
      const r = await fetch(`${base}/rest/v1/${table}`, { method: "POST", headers: { ...h, Prefer: "return=representation" }, body: JSON.stringify(row) });
      if (!r.ok) throw new Error(`database answered HTTP ${r.status}`);
      return r.json();
    },
  };
}

export function n8nClient(base, secret) {
  const b = String(base || "").replace(/\/$/, "");
  return async (hook, body, { form = false, timeoutMs = 120000 } = {}) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(`${b}/${hook}`, { method: "POST", signal: ctl.signal, headers: { "X-AA-Secret": secret, ...(form ? {} : { "Content-Type": "application/json" }) }, body: form ? body : JSON.stringify(body) });
      const j = await r.json().catch(() => ({ ok: false, error: `n8n answered HTTP ${r.status}` }));
      if (r.status === 404) return { ok: false, error: "The n8n workflow is not active (webhook not found)." };
      return j;
    } catch (e) {
      return { ok: false, error: e.name === "AbortError" ? "n8n took too long to answer" : `n8n could not be reached (${e.message})` };
    } finally { clearTimeout(t); }
  };
}

function sameText(a, b) {
  const x = String(a || ""), y = String(b || "");
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return d === 0;
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 8e6) break; }
  try { return JSON.parse(raw || "{}"); } catch (e) { return {}; }
}

const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); };

// deps (for tests / demo): { db: {rpc, insert}, n8n: fn, passcode, demo }
export function createApi(deps = {}) {
  const cfg = () => {
    const db = deps.db || (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY ? supabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY) : null);
    const n8n = deps.n8n || (process.env.N8N_WEBHOOK_BASE && process.env.N8N_WEBHOOK_SECRET ? n8nClient(process.env.N8N_WEBHOOK_BASE, process.env.N8N_WEBHOOK_SECRET) : null);
    return { db, n8n, passcode: deps.passcode ?? process.env.PORTAL_PASSCODE ?? "", demo: !!deps.demo };
  };
  const guard = async (req, res, { write = false } = {}) => {
    const c = cfg();
    if (req.method !== (write ? "POST" : "GET")) { send(res, 405, { ok: false, error: `Use ${write ? "POST" : "GET"}.` }); return null; }
    if (!c.db) { send(res, 500, { ok: false, error: "The portal is not set up yet: the database details are missing (see the setup guide)." }); return null; }
    if (!write) {
      if (!c.passcode) { send(res, 403, { ok: false, error: "The portal is locked: no recruiter passcode is set on the server (PORTAL_PASSCODE)." }); return null; }
      const h = (req.headers && (req.headers["x-portal-passcode"] || req.headers["X-Portal-Passcode"])) || "";
      if (!sameText(h, c.passcode)) { send(res, 401, { ok: false, need_passcode: true, demo: c.demo, error: "Recruiter passcode needed." }); return null; }
      return { c, body: {} };
    }
    const body = await readBody(req);
    if (!c.passcode) { send(res, 403, { ok: false, error: "Changes are switched off: no recruiter passcode is set on the server." }); return null; }
    if (!sameText(body.passcode, c.passcode)) { send(res, 401, { ok: false, error: "Wrong recruiter passcode." }); return null; }
    if (!c.n8n && !c.demo) { send(res, 500, { ok: false, error: "The n8n connection is not set up yet (see the setup guide)." }); return null; }
    return { c, body };
  };

  return {
    // GET /api/portal: everything the pages show
    async portal(req, res) {
      const g = await guard(req, res); if (!g) return;
      try {
        const data = await g.c.db.rpc("portal_data");
        send(res, 200, { ok: true, demo: g.c.demo, ...data, test_questions: TEST.questions, test_rule: TEST.rule, samples: SAMPLES.map((s) => s.file_name), repo_cvs: REPO_CVS });
      } catch (e) { send(res, 502, { ok: false, error: "Could not read the database: " + e.message }); }
    },
    // POST /api/ask { passcode, question }
    async ask(req, res) {
      const g = await guard(req, res, { write: true }); if (!g) return;
      const q = String(g.body.question || "").trim().slice(0, 500);
      if (!q) return send(res, 400, { ok: false, error: "Type a question first." });
      send(res, 200, await g.c.n8n("aa-rc-ask-api", { question: q, source: "portal" }));
    },
    // POST /api/test-run { passcode }: asks the bot the 10 questions, grades, saves
    async testRun(req, res) {
      const g = await guard(req, res, { write: true }); if (!g) return;
      const answers = new Array(TEST.questions.length);
      let next = 0;
      const worker = async () => { while (next < TEST.questions.length) { const i = next++; answers[i] = await g.c.n8n("aa-rc-ask-api", { question: TEST.questions[i].question, source: "test" }); } };
      await Promise.all([worker(), worker(), worker()]);
      const run = gradeRun(TEST.questions, answers);
      try { await g.c.db.insert("test_runs", { score: run.score, total: run.total, details: run.details }); } catch (e) { run.save_error = e.message; }
      send(res, 200, { ok: true, ...run, run_at: new Date().toISOString() });
    },
    // POST /api/upload-cv { passcode, file_name, data_b64 }
    async uploadCv(req, res) {
      const g = await guard(req, res, { write: true }); if (!g) return;
      const name = String(g.body.file_name || "cv").slice(0, 200);
      let buf;
      try { buf = Buffer.from(String(g.body.data_b64 || ""), "base64"); } catch (e) { buf = Buffer.alloc(0); }
      if (!buf.length) return send(res, 400, { ok: false, error: "The file is empty." });
      if (buf.length > 3.5e6) return send(res, 413, { ok: false, error: "The file is over 3.5 MB. Send a smaller PDF or Word file." });
      const form = new FormData();
      form.append("file", new Blob([buf]), name);
      form.append("file_name", name);
      send(res, 200, await g.c.n8n("aa-rc-cv", form, { form: true }));
    },
    // GET /api/cv?f=<file name>: opens one of the 60 test CVs (made-up people, also in the public repo).
    // Only names from data/cvs-index.json are served, so no other file on the server can be read.
    async cv(req, res) {
      const f = new URL(req.url || "/", "http://x").searchParams.get("f") || "";
      if (!REPO_CVS.includes(f)) { res.statusCode = 404; return res.end("CV not found"); }
      const type = f.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      res.statusCode = 200;
      res.setHeader("Content-Type", type);
      res.setHeader("Content-Disposition", (type === "application/pdf" ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(f));
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.end(fs.readFileSync(path.join(ROOT, "data", "cvs", f)));
    },
    // POST /api/add-role { passcode, file_name, transcript | sample }
    async addRole(req, res) {
      const g = await guard(req, res, { write: true }); if (!g) return;
      const sample = SAMPLES.find((s) => s.file_name === g.body.sample);
      const transcript = sample ? sample.transcript : String(g.body.transcript || "");
      const file_name = sample ? sample.file_name : String(g.body.file_name || "pasted call notes").slice(0, 200);
      if (transcript.trim().length < 200) return send(res, 400, { ok: false, error: "Paste the whole call transcript (at least a few sentences)." });
      send(res, 200, await g.c.n8n("aa-rc-role", { file_name, transcript }));
    },
  };
}
