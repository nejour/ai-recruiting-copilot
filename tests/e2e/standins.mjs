// Stand-ins for Gemini, Slack, GoHighLevel and Gmail, used only to run the real
// n8n workflows end to end on a laptop (tests/e2e/run-n8n.mjs). They answer in the
// same shape as the real APIs. Gemini answers with the "ideal" reading of each CV /
// transcript recorded in data/ground-truth/, so the test checks the plumbing.
import http from "node:http";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));
const FILES = read("../../data/ground-truth/cv-files.json");
const TEXTS = read("../../data/ground-truth/cv-texts.json");
const JDS = read("../../data/ground-truth/ideal-jds.json");
const TRANSCRIPTS = Object.fromEntries(Object.keys(JDS).map((f) => [f, fs.readFileSync(new URL("../../data/transcripts/" + f, import.meta.url), "utf8")]));

// how a good AI reads the 10 test questions (the code then checks it)
export const ASK = {
  "Who has 3+ years of GHL and speaks Arabic?": [{ term: "GHL", kind: "skill", min_years: 3, must: true }, { term: "Arabic", kind: "language", min_years: 0, level: "any", must: true }],
  "Find React developers with at least 4 years of React who also know Node.js": [{ term: "React", kind: "skill", min_years: 4, must: true }, { term: "Node.js", kind: "skill", min_years: 0, must: true }],
  "customer success people who speak spanish and use zendesk": [{ term: "customer success", kind: "skill", min_years: 0, must: true }, { term: "spanish", kind: "language", min_years: 0, level: "any", must: true }, { term: "zendesk", kind: "skill", min_years: 0, must: true }],
  "Who knows QuickBooks and has 2+ years as an executive assistant?": [{ term: "QuickBooks", kind: "skill", min_years: 0, must: true }, { term: "executive assistant", kind: "skill", min_years: 2, must: true }],
  "media buyers with 3 years or more on Meta ads who also run Google Ads": [{ term: "media buyers", kind: "other", min_years: 0, must: true }, { term: "Meta ads", kind: "skill", min_years: 3, must: true }, { term: "Google Ads", kind: "skill", min_years: 0, must: true }],
  "Anyone with Salesforce CPQ experience?": [{ term: "Salesforce CPQ", kind: "skill", min_years: 0, must: true }],
  "Who has 10+ years of GoHighLevel?": [{ term: "GoHighLevel", kind: "skill", min_years: 10, must: true }],
  "Who has worked with n8n?": [{ term: "n8n", kind: "skill", min_years: 0, must: true }],
  "Who has set up Kajabi for clients?": [{ term: "Kajabi", kind: "skill", min_years: 0, must: true }],
  "List everyone who speaks Portuguese": [{ term: "Portuguese", kind: "language", min_years: 0, level: "any", must: true }],
};

const calls = [];
let ts = 1000, ids = 0;
export const state = { failGemini: false, failGmail: 0 };
const gem = (obj) => ({ candidates: [{ content: { parts: [{ text: typeof obj === "string" ? obj : JSON.stringify(obj) }] }, finishReason: "STOP" }] });

function gemini(body) {
  const parts = body.contents[0].parts;
  const prompt = parts[0].text;
  if (prompt.startsWith("You read one CV")) {
    const text = parts[1].text.replace(/^CV text:\n<<<\n/, "").replace(/\n>>>$/, "");
    // n8n's PDF reader spaces text a little differently from ours: pick the most similar CV text
    const words = (t) => new Set(t.toLowerCase().split(/[^a-z0-9@.+]+/).filter((w) => w.length > 1));
    const W = words(text);
    let f = null, best = 0;
    for (const x of FILES) {
      const X = words(TEXTS[x.file].text);
      let inter = 0; for (const w of W) if (X.has(w)) inter++;
      const sim = inter / (W.size + X.size - inter);
      if (sim > best) { best = sim; f = x; }
    }
    return gem(f ? f.ideal : { full_name: "", email: "", phone: "", cv_date: "", jobs: [], skills_listed: [], languages: [] });
  }
  if (prompt.startsWith("This is a scanned CV")) {
    const joy = fs.readFileSync(new URL("../../data/cvs/Joy Bautista - scanned CV.pdf", import.meta.url)).toString("base64");
    return gem(parts[1].inline_data.data === joy ? TEXTS["Joy Bautista - scanned CV.pdf"].text : "UNREADABLE");
  }
  if (prompt.startsWith("You are a recruiter")) {
    const f = Object.keys(TRANSCRIPTS).find((k) => prompt.includes(TRANSCRIPTS[k].trim().slice(0, 200)));
    return gem(f ? JDS[f] : { title: "" });
  }
  if (prompt.startsWith("You turn a recruiter")) {
    const q = prompt.split("Question: ")[1];
    return gem({ requirements: ASK[q] || [] });
  }
  return gem("?");
}

const PIPES = { pipelines: [{ id: "pipe1", name: "AA-Candidate Pipeline", stages: ["Outreach Approved", "Contacted", "Replied", "Interviewing", "Submitted to Client", "Placed", "Closed - No Response", "Closed - Not a Fit"].map((n, i) => ({ id: "st" + i, name: n })) }] };

export function start(port = 5999) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const body = raw && /json/.test(req.headers["content-type"] || "") ? JSON.parse(raw) : raw;
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
      const p = url.pathname;
      if (p === "/calls") return send(200, calls);
      if (p === "/state") { Object.assign(state, body); return send(200, state); }
      if (p.startsWith("/gemini/")) {
        if (req.headers["x-goog-api-key"] !== "test-gemini-key") return send(403, { error: { message: "bad key" } });
        if (state.failGemini) return send(503, { error: { message: "The model is overloaded" } });
        return send(200, gemini(body));
      }
      if (p === "/slack/chat.postMessage") return send(200, req.headers.authorization === "Bearer xoxb-test" ? { ok: true, channel: "C0TEST", ts: String(++ts) + ".0001" } : { ok: false, error: "invalid_auth" });
      if (p === "/slack/chat.update") return send(200, { ok: true, channel: body.channel, ts: body.ts });
      if (p.startsWith("/respond/")) return send(200, { ok: true });
      if (p === "/ghl/contacts/upsert") return send(200, { contact: { id: "ghl-c-" + (++ids) } });
      if (p === "/ghl/opportunities/pipelines") return send(200, PIPES);
      if (p === "/ghl/opportunities/upsert") return send(200, { opportunity: { id: "ghl-o-" + (++ids) } });
      if (p === "/ghl/opportunities/search") return send(200, { opportunities: state.opps || [] });
      if (p.startsWith("/ghl/opportunities/")) return send(200, { opportunity: { id: p.split("/").pop() } });
      if (p === "/gmail/send") {
        if (state.failGmail > 0) { state.failGmail--; return send(500, { error: "Gmail is down" }); }
        return send(200, { id: "gm-" + (++ids), threadId: "th-" + ids, labelIds: ["SENT"] });
      }
      send(404, { error: "no stand-in for " + p });
    });
  });
  return new Promise((r) => server.listen(port, () => r(server)));
}

if (process.argv[1] && process.argv[1].endsWith("standins.mjs")) start().then(() => console.log("stand-ins on :5999"));
