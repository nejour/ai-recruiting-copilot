// Logic tests: the same functions are pasted into the n8n Code nodes by scripts/build-workflows.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { canonicalSkill, normalizeLevel, textMentionsSkill } from "../lib/taxonomy.mjs";
import { docxText, detectKind, textQuality, inflateRaw, toBase64 } from "../lib/files.mjs";
import { parseMonth, validateProfile, cvSignature } from "../lib/profile.mjs";
import { geminiJson } from "../lib/util.mjs";
import { parseQuestionRules, validateAiQuery, makeRequirement, search, describeQuery, understandQuestion } from "../lib/search.mjs";
import { quoteFound, validateJd, jdMarkdown, clientJdEmail } from "../lib/jd.mjs";
import { sha256, hmacSha256Hex, verifySlack, parseForm, parseAction, jdBlocks, shortlistBlocks, askBlocks } from "../lib/slack.mjs";
import { planOutreach, highlightPhrase } from "../lib/outreach.mjs";
import { normalizeReply } from "../lib/human.mjs";
import { pickStage } from "../lib/ghl.mjs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));
const GT = read("../data/ground-truth/profiles.json");
const FILES = read("../data/ground-truth/cv-files.json");
const TEXTS = read("../data/ground-truth/cv-texts.json");
const QUESTIONS = read("../data/test-questions.json").questions;
const CV_DIR = new URL("../data/cvs/", import.meta.url);

// The CV bank as the workflow would build it, if Gemini read every CV perfectly:
// "ideal" answers recorded when the CVs were rendered, checked against the real file text.
function cvBank() {
  const people = {};
  for (const f of FILES) {
    const { profile } = validateProfile(f.ideal, TEXTS[f.file].text, { fallbackDate: "2026-12-19", fileName: f.file });
    const cur = people[f.person];
    if (!cur || (profile.cv_date || "") > (cur.profile.cv_date || "")) {
      people[f.person] = { candidate_id: f.person, version_id: f.file, full_name: profile.full_name, cv_file: f.file, cv_date: profile.cv_date, read_by_ocr: TEXTS[f.file].method === "ocr", profile, text: TEXTS[f.file].text };
    }
  }
  return Object.values(people);
}

test("vocabulary: spellings map to one skill, and unknown products are not widened", () => {
  assert.equal(canonicalSkill("GHL"), "GoHighLevel");
  assert.equal(canonicalSkill("Go High Level"), "GoHighLevel");
  assert.equal(canonicalSkill("QBO"), "QuickBooks Online");
  assert.equal(canonicalSkill("NodeJS"), "Node.js");
  assert.equal(canonicalSkill("Facebook Ads"), "Meta Ads");
  assert.equal(canonicalSkill("Salesforce CPQ"), null);
  assert.equal(normalizeLevel("C1"), "fluent");
  assert.equal(normalizeLevel("Mother tongue"), "native");
  assert.equal(normalizeLevel("Conversational"), "professional");
  assert.equal(normalizeLevel("A2"), "basic");
  assert.equal(textMentionsSkill("Tools: Make, Zapier", "Make"), true);
  assert.equal(textMentionsSkill("I make great funnels", "Make"), false, "the verb 'make' is not the tool Make");
});

test("dates: every format in the CVs is read, a bare year counts Jan-Dec", () => {
  assert.equal(parseMonth("Mar. 2021"), "2021-03");
  assert.equal(parseMonth("03/2021"), "2021-03");
  assert.equal(parseMonth("2021-03"), "2021-03");
  assert.equal(parseMonth("September 2019"), "2019-09");
  assert.equal(parseMonth("Today"), "present");
  assert.equal(parseMonth("2019"), "2019-01");
  assert.equal(parseMonth("2019", { end: true }), "2019-12");
  assert.equal(parseMonth("sometime"), null);
});

test("Word files are read without extra modules (ours + one saved by LibreOffice)", () => {
  const docx = fs.readdirSync(CV_DIR).filter((f) => f.endsWith(".docx"));
  assert.equal(docx.length, 22);
  for (const f of docx) assert.ok(textQuality(docxText(new Uint8Array(fs.readFileSync(new URL(f, CV_DIR))))).ok, f);
  const lo = docxText(new Uint8Array(fs.readFileSync(new URL("./fixtures/saved-by-libreoffice.docx", import.meta.url))));
  assert.match(lo, /Piotr Nowak/);
  // our inflate == zlib
  const sample = Buffer.from("Hello hello hello GoHighLevel ".repeat(200));
  assert.deepEqual(Buffer.from(inflateRaw(new Uint8Array(zlib.deflateRawSync(sample)))), sample);
  assert.deepEqual(Buffer.from(inflateRaw(new Uint8Array(zlib.deflateRawSync(sample, { level: 0 })))), sample, "stored blocks");
  assert.equal(toBase64(new Uint8Array([250, 1, 2, 3])), Buffer.from([250, 1, 2, 3]).toString("base64"));
});

test("file types: old .doc and unknown files are flagged, a scan has no text", () => {
  assert.equal(detectKind("cv.doc", "", new Uint8Array(fs.readFileSync(new URL("./fixtures/old-format.doc", import.meta.url)))).kind, "unsupported");
  assert.equal(detectKind("cv.pages", "", new Uint8Array([1, 2, 3, 4, 5])).kind, "unsupported");
  assert.equal(detectKind("x.pdf", "", new Uint8Array(fs.readFileSync(new URL("Omar_Haddad_CV.pdf", CV_DIR)))).kind, "pdf");
  assert.equal(textQuality("").ok, false);
  assert.equal(textQuality(TEXTS["Omar_Haddad_CV.pdf"].text).ok, true);
});

test("the CV checker drops anything the AI made up", () => {
  const f = FILES.find((x) => x.file === "Omar_Haddad_CV.pdf");
  const text = TEXTS[f.file].text;
  const fake = JSON.parse(JSON.stringify(f.ideal));
  fake.jobs[0].skills.push("Salesforce", "n8n");       // not in this CV
  fake.skills_listed.push("Kajabi");
  fake.languages.push({ name: "Spanish", level: "fluent" });
  fake.email = "someone.else@example.com";
  const { profile, dropped } = validateProfile(fake, text, { fallbackDate: "2026-12-19" });
  assert.ok(!profile.skills.includes("Salesforce") && !profile.skills.includes("n8n") && !profile.skills.includes("Kajabi"));
  assert.ok(!profile.languages.some((l) => l.name === "Spanish"));
  assert.equal(profile.email, null);
  assert.ok(dropped.length >= 5, dropped.join("; "));
  const wrongName = validateProfile({ ...f.ideal, full_name: "Invented Person" }, text);
  assert.equal(wrongName.ok, false);
});

test("years per skill are computed by code from job dates, and match the ground truth", () => {
  const bank = cvBank();
  const months = (p, s) => { // same rule as scripts/data/make_profiles.py
    const set = new Set();
    for (const j of p.jobs) if (j.skills.includes(s)) {
      const [sy, sm] = j.start.split("-").map(Number); const e = j.end === "present" ? p.cv_date : j.end; const [ey, em] = e.split("-").map(Number);
      for (let i = sy * 12 + sm; i < ey * 12 + em; i++) set.add(i);
    }
    return set.size;
  };
  const latest = GT.profiles.map((p) => GT.updated[p.name] || p);
  let checked = 0;
  for (const p of latest) {
    const c = bank.find((x) => x.full_name === p.name);
    for (const s of ["GoHighLevel", "React", "Meta Ads", "Executive Assistant"]) {
      if (p.name === "Elena Popescu" || p.name === "Thabo Nkosi") continue; // year-only dates on purpose
      assert.equal(c.profile.skill_months[s] || 0, months(p, s), `${p.name} ${s}`);
      checked++;
    }
  }
  assert.ok(checked > 200);
});

test("the same CV in PDF and Word has the same signature; an updated CV does not", () => {
  const sig = (file) => cvSignature(validateProfile(FILES.find((x) => x.file === file).ideal, TEXTS[file].text).profile);
  assert.equal(sig("Valentina_Rojas_CV.pdf"), sig("Valentina Rojas - Resume.docx"));
  assert.equal(sig("Mariana_Silva_CV.pdf"), sig("Mariana S - Paid Media.docx"));
  assert.notEqual(sig("Ali Raza CV.pdf"), sig("Ali-Raza-Resume.docx"));
  assert.notEqual(sig("Hira_Qureshi_CV.docx"), sig("Hira Qureshi - Automation Engineer.pdf"));
});

test("the 10 test questions: 10/10 with the backup parser on the CV bank", () => {
  const bank = cvBank();
  assert.equal(bank.length, 55);
  for (const q of QUESTIONS) {
    const r = search(parseQuestionRules(q.question), bank);
    if (q.no_match) { assert.equal(r.no_match, true, q.question); assert.equal(r.matches.length, 0); }
    else assert.deepEqual(r.matches.map((m) => m.name).sort(), q.expected, q.question + " -> " + describeQuery(parseQuestionRules(q.question)));
    for (const m of r.matches) { assert.ok(m.cv_file && m.cv.startsWith(m.cv_file)); assert.ok(m.reason1 && m.reason2); assert.ok(m.score >= 0 && m.score <= 100); }
  }
});

test("updated CV wins: Ali only qualifies on his new CV, Hira's n8n only exists in hers", () => {
  const bank = cvBank();
  assert.equal(bank.find((c) => c.full_name === "Ali Raza").cv_file, "Ali-Raza-Resume.docx");
  assert.equal(bank.find((c) => c.full_name === "Hira Qureshi").cv_file, "Hira Qureshi - Automation Engineer.pdf");
});

test("the AI's reading of a question is checked by code", () => {
  const q = validateAiQuery({ requirements: [
    { term: "Salesforce CPQ", kind: "skill", min_years: 0, must: true },
    { term: "customer success people", kind: "other", min_years: 0, must: true },
    { term: "developers", kind: "other", min_years: 0, must: true },
    { term: "Spanish", kind: "language", min_years: 0, level: "fluent", must: true },
    { term: "GHL", kind: "skill", min_years: 3, must: true },
    { term: "Zapier or Make", kind: "skill", min_years: 0, must: false },
  ] });
  assert.deepEqual(q.map((r) => r.type), ["keyword", "skill", "language", "skill", "skill_any"]);
  assert.equal(q[0].phrase, "salesforce cpq");
  assert.equal(q[2].min_level, "fluent");
  assert.equal(q[3].skill, "GoHighLevel");
  assert.equal(q[3].min_years, 3);
  assert.throws(() => validateAiQuery({ nope: 1 }));
  const gem = (o) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
  const q1 = "who has 3+ years of GHL and speaks Arabic?";
  assert.equal(understandQuestion(gem({ requirements: [] }), q1).reqs.length, 2, "AI found nothing -> backup parser");
  assert.match(understandQuestion({ error: { message: "503" } }, q1).how, /backup rules/);
  assert.equal(understandQuestion(gem({ requirements: [{ term: "GHL", kind: "skill", min_years: 3, must: true }] }), q1).how, "AI");
  assert.throws(() => geminiJson({ candidates: [] }));
});

test("no good match: says so, and the hint is about real people only", () => {
  const bank = cvBank();
  const r = search([makeRequirement({ term: "GoHighLevel", kind: "skill", min_years: 10 })], bank);
  assert.equal(r.no_match, true);
  assert.equal(r.matches.length, 0);
  const named = r.message.match(/\(([^)]+)\)\.$/);
  assert.ok(named && bank.some((c) => c.full_name === named[1]), r.message);
  const r2 = search([makeRequirement({ term: "Rust", kind: "skill" })], bank);
  assert.match(r2.message, /No CV mentions "rust"/);
  assert.equal(search([], bank).no_match, true);
});

test("shortlist mode fills to 5 with clearly marked close matches", () => {
  const bank = cvBank();
  const reqs = [makeRequirement({ term: "React", kind: "skill", min_years: 4 }), makeRequirement({ term: "Node.js", kind: "skill" })];
  const r = search(reqs, bank, { mode: "shortlist" });
  assert.equal(r.matches.length, 5);
  assert.deepEqual(r.matches.slice(0, 3).map((m) => m.label), ["strong", "strong", "strong"]);
  assert.ok(r.matches.slice(3).every((m) => m.label === "close" && /Short on/.test(m.reason2)));
  const ask = search(reqs, bank);
  assert.equal(ask.matches.length, 3);
  assert.ok(ask.close.some((c) => c.name === "Karim Nassar"));
});

const BRIGHTPATH = fs.readFileSync(new URL("../data/transcripts/01-brightpath-growth-ghl-specialist.txt", import.meta.url), "utf8");
const AI_JD = {
  title: "GoHighLevel Automation Specialist", client_company: "Brightpath Growth", client_contact: "Dana Whitfield",
  client_email: "dana@brightpathgrowth.example", summary: "Build and run GoHighLevel for a dental marketing agency.",
  responsibilities: ["Set up sub-accounts and snapshots", "Build workflows and calendars", "Connect GHL to other tools"],
  must_haves: [
    { text: "3+ years hands-on GoHighLevel", term: "GoHighLevel", kind: "skill", min_years: 3, quote: "Let's say three years minimum" },
    { text: "Zapier or Make", term: "Zapier or Make", kind: "skill", min_years: 0, quote: "they need to know at least one of Zapier or Make well enough" },
    { text: "Fluent English", term: "English", kind: "language", min_years: 0, level: "fluent", quote: "English has to be fluent" },
    { text: "Salesforce admin", term: "Salesforce", kind: "skill", min_years: 0, quote: "must know Salesforce administration" },
  ],
  nice_to_haves: [
    { text: "Arabic", term: "Arabic", kind: "language", min_years: 0, level: "any", quote: "if they speak Arabic, that's a big plus" },
    { text: "n8n", term: "n8n", kind: "skill", min_years: 0, quote: "That would be a nice bonus, not a must" },
  ],
  not_required: ["ActiveCampaign", "Copywriting"], hours: "4 hours overlap 9am-1pm ET", employment: "Full time contractor", pay: "$15-22/hour", start_date: "within 2-3 weeks", budget_max_usd_per_hour: 22,
};

test("JD: requirements must be quoted from the call; invented ones are flagged and not searched", () => {
  assert.equal(quoteFound("Let's say three years minimum", BRIGHTPATH), true);
  assert.equal(quoteFound("must know Salesforce administration", BRIGHTPATH), false);
  const { jd, requirements, warnings } = validateJd(AI_JD, BRIGHTPATH);
  assert.ok(warnings.some((w) => /Salesforce admin/.test(w)));
  assert.ok(!requirements.some((r) => r.skill === "Salesforce"));
  assert.deepEqual(requirements.find((r) => r.type === "skill_any").skills, ["Zapier", "Make"]);
  assert.equal(requirements.find((r) => r.language === "English").must, false, "English is a bonus, never a filter");
  assert.equal(requirements.find((r) => r.skill === "GoHighLevel").min_years, 3);
  assert.equal(jd.client_email, "dana@brightpathgrowth.example");
  const bad = validateJd({ ...AI_JD, client_email: "ceo@invented.example" }, BRIGHTPATH);
  assert.equal(bad.jd.client_email, "dana@brightpathgrowth.example");
  assert.match(jdMarkdown(jd), /\*Must have\*/);
  assert.match(clientJdEmail(jd, { recruiter_name: "Sam" }).html, /Hi Dana/);
  const shortlist = search(requirements, cvBank(), { mode: "shortlist", budgetMax: jd.budget_max });
  assert.equal(shortlist.matches.length, 5);
  assert.ok(shortlist.matches[0].label === "strong");
});

test("Slack: our SHA-256/HMAC equals Node's; signatures, replays and forms are checked", () => {
  for (const s of ["", "abc", "x".repeat(1000), "héllo ✓"]) assert.equal(Buffer.from(sha256(s)).toString("hex"), crypto.createHash("sha256").update(s).digest("hex"));
  assert.equal(hmacSha256Hex("secret", "v0:1:body"), crypto.createHmac("sha256", "secret").update("v0:1:body").digest("hex"));
  const raw = "payload=" + encodeURIComponent(JSON.stringify({ type: "block_actions", user: { id: "U1", username: "sam" }, actions: [{ action_id: "jd_approve", value: "role-1|tok" }], channel: { id: "C1" }, message: { ts: "1.2" } }));
  const ts = 1_800_000_000;
  const sig = "v0=" + crypto.createHmac("sha256", "s3cret").update(`v0:${ts}:${raw}`).digest("hex");
  assert.equal(verifySlack({ rawBody: raw, timestamp: ts, signature: sig, signingSecret: "s3cret", nowSec: ts + 10 }).ok, true);
  assert.equal(verifySlack({ rawBody: raw, timestamp: ts, signature: sig, signingSecret: "s3cret", nowSec: ts + 900 }).ok, false);
  assert.equal(verifySlack({ rawBody: raw + "x", timestamp: ts, signature: sig, signingSecret: "s3cret", nowSec: ts }).ok, false);
  const a = parseAction(parseForm(raw));
  assert.deepEqual([a.action, a.id, a.token, a.user_id, a.channel, a.ts], ["jd_approve", "role-1", "tok", "U1", "C1", "1.2"]);
  assert.equal(parseForm("text=who+has+3%2B+years").text, "who has 3+ years");
});

test("Slack messages stay inside Slack's limits", () => {
  const { jd, requirements, warnings, understood } = validateJd(AI_JD, BRIGHTPATH);
  const role = { id: "r1", approval_token: "t", jd, warnings, understood, title: jd.title, transcript_file: "01.txt" };
  const b1 = jdBlocks(role, { portalUrl: "https://x.vercel.app" });
  assert.ok(b1.length < 50 && b1.some((b) => b.type === "actions"));
  assert.ok(!jdBlocks(role, { decided: { text: "ok" } }).some((b) => b.type === "actions"), "no buttons after a decision");
  const r = search(requirements, cvBank(), { mode: "shortlist" });
  const items = r.matches.map((m, i) => ({ ...m, id: "i" + i, approval_token: "t", status: i === 0 ? "approved" : "proposed", decided_by: "U1", cv_label: m.cv }));
  const b2 = shortlistBlocks(role, items, { understood });
  assert.ok(b2.length < 50);
  for (const b of [...b1, ...b2]) if (b.text) assert.ok(b.text.text.length <= 3000);
  assert.equal(b2.filter((b) => b.type === "actions").length, 4);
  const empty = shortlistBlocks(role, [], { message: "No CV mentions Rust." });
  assert.match(JSON.stringify(empty), /No good match/);
  assert.match(JSON.stringify(askBlocks("q", { no_match: true, message: "No good match.", matches: [], close: [] }, { unreadable: 1 })), /couldn't be read/);
});

test("outreach: 3 emails on days 0/2/5, built from CV facts, names escaped", () => {
  const mails = planOutreach({ role: { id: "r1", title: "GHL Specialist", jd: { hours: "9-1 ET", pay: "$15-22/h" } },
    cand: { candidate_id: "c1", name: "<b>Omar</b> Haddad", email: "o@x.example", reason1: "✓ GoHighLevel 5.2 yrs (since 2021, latest at Clickstack Digital) · ✓ Arabic: Native" },
    settings: { outreach_days: "0,2,5", recruiter_name: "Sam" }, now: new Date("2026-12-01T10:00:00Z") });
  assert.deepEqual(mails.map((m) => m.kind), ["outreach_1", "outreach_2", "outreach_3"]);
  assert.deepEqual(mails.map((m) => m.send_at.slice(0, 10)), ["2026-12-01", "2026-12-03", "2026-12-06"]);
  assert.match(mails[0].html, /5\.2 years of GoHighLevel \(most recently at Clickstack Digital\) and Arabic \(native\)/);
  assert.ok(!mails[0].html.includes("<b>Omar"));
  assert.deepEqual(highlightPhrase("~ React 2 yrs · ✓ Node.js (listed in skills)"), ["Node.js"]);
});

test("replies: out-of-office and bounces are not a reply", () => {
  assert.equal(normalizeReply({ id: "1", threadId: "t", from: "Omar <o@x.example>", subject: "Re: role" }).skip, null);
  assert.ok(normalizeReply({ id: "1", threadId: "t", from: "o@x.example", subject: "Automatic reply: away" }).skip);
  assert.ok(normalizeReply({ id: "1", threadId: "t", from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification" }).skip);
});

test("GoHighLevel stages are found by name", () => {
  const p = { pipelines: [{ id: "p1", name: "AA-Candidate Pipeline", stages: [{ id: "s1", name: "Outreach Approved" }, { id: "s2", name: "Contacted" }] }] };
  assert.deepEqual(pickStage(p, "aa-candidate pipeline", "Contacted"), { pipelineId: "p1", stageId: "s2" });
  assert.throws(() => pickStage(p, "AA-Candidate Pipeline", "Hired"), /not found/);
});

import { gradeAnswer, gradeRun } from "../lib/testrun.mjs";
import { createApi } from "../lib/portal-server.mjs";

test("test page grading is strict: extra or missing people fail", () => {
  const q = { n: 1, question: "x", expected: ["A", "B"], no_match: false };
  assert.equal(gradeAnswer(q, { matches: [{ name: "B" }, { name: "A" }] }).pass, true);
  assert.equal(gradeAnswer(q, { matches: [{ name: "A" }, { name: "B" }, { name: "C" }] }).pass, false);
  assert.deepEqual(gradeAnswer(q, { matches: [{ name: "A" }] }).missing, ["B"]);
  const nm = { n: 2, question: "y", expected: [], no_match: true };
  assert.equal(gradeAnswer(nm, { no_match: true, matches: [] }).pass, true);
  assert.equal(gradeAnswer(nm, { no_match: false, matches: [{ name: "Z" }] }).pass, false);
  assert.equal(gradeAnswer(q, { error: "n8n down" }).pass, false);
  assert.equal(gradeRun([q, nm], [{ matches: [{ name: "A" }, { name: "B" }] }, { no_match: true, matches: [] }]).score, 2);
});

test("portal server: reading and changes need the passcode, keys never leave the server", async () => {
  const calls = [];
  const api = createApi({ db: { rpc: async () => ({ roles: [], status: {} }), insert: async (t, r) => calls.push(["insert", t, r.score]) },
    n8n: async (hook, body) => { calls.push([hook, body.question]); return { ok: true, no_match: true, matches: [] }; }, passcode: "s3cret" });
  const call = async (fn, method, body, headers = {}) => {
    const out = { headers: {} };
    const res = { statusCode: 0, setHeader: (k, v) => (out.headers[k] = v), end: (s) => (out.body = JSON.parse(s)) };
    await api[fn]({ method, body, headers }, res);
    return { code: res.statusCode, ...out.body };
  };
  assert.equal((await call("portal", "GET")).code, 401, "no passcode: nothing is shown");
  assert.equal((await call("portal", "GET", undefined, { "x-portal-passcode": "wrong" })).code, 401);
  const p = await call("portal", "GET", undefined, { "x-portal-passcode": "s3cret" });
  assert.equal(p.ok, true);
  assert.equal(p.test_questions.length, 10);
  assert.ok(!JSON.stringify(p).includes("s3cret"));
  assert.equal((await call("ask", "POST", { question: "x", passcode: "wrong" })).code, 401);
  assert.equal((await call("ask", "POST", { question: "who knows n8n", passcode: "s3cret" })).ok, true);
  const run = await call("testRun", "POST", { passcode: "s3cret" });
  assert.equal(run.total, 10);
  assert.equal(run.score, 2, "only the two no-match questions pass when the bot returns nobody");
  assert.ok(calls.some((c) => c[0] === "insert" && c[1] === "test_runs"));
  assert.equal((await call("addRole", "POST", { passcode: "s3cret", transcript: "too short" })).code, 400);
  assert.equal((await call("addRole", "POST", { passcode: "s3cret", sample: "01-brightpath-growth-ghl-specialist.txt" })).ok, true);
});
