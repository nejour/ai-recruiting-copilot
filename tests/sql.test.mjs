// Runs the real schema and every SQL statement the workflows use against an
// in-memory Postgres (PGlite): all 60 CVs in upload order, then a role from call
// notes to a candidate's reply.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import * as S from "../lib/sql.mjs";
import { hashText } from "../lib/util.mjs";
import { toBase64, textQuality } from "../lib/files.mjs";
import { validateProfile } from "../lib/profile.mjs";
import { parseQuestionRules, search } from "../lib/search.mjs";
import { validateJd, transcriptMeta, roleSlug, clientJdEmail } from "../lib/jd.mjs";
import { planOutreach } from "../lib/outreach.mjs";
import { normalizeReply } from "../lib/human.mjs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));
const FILES = read("../data/ground-truth/cv-files.json");
const TEXTS = read("../data/ground-truth/cv-texts.json");
const QUESTIONS = read("../data/test-questions.json").questions;
const db = new PGlite({ extensions: { pgcrypto } });
const q = async (sql) => (await db.query(sql)).rows;
const one = async (sql) => (await q(sql))[0];
let settings;

test.before(async () => {
  const schema = fs.readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  await db.exec(schema);
  await db.exec(schema); // running it twice is safe
  await db.exec("update settings set value = 'me@test.example' where key = 'test_recipient'");
  settings = await one(S.SQL_SETTINGS);
});

// What workflow 1 does with one uploaded file (Gemini's answer = the ideal reading recorded at render time).
async function uploadCv(fileName, { ideal, text, bytes }) {
  const reg = await one(S.sqlRegisterFile({ file_name: fileName, file_hash: hashText(toBase64(bytes)), mime: "application/pdf", size_bytes: bytes.length }));
  if (reg.same_file_id) return one(S.sqlFileIsCopy(reg.file_id, reg));
  if (!textQuality(text).ok) return one(S.sqlFileProblem(reg.file_id, fileName, "unreadable", "almost no text"));
  const { profile, problems } = validateProfile(ideal, text, { fallbackDate: new Date().toISOString(), fileName });
  return one(S.sqlIngest({ file_id: reg.file_id, file_name: fileName, received_at: new Date().toISOString(), read_by_ocr: false, read_method: "pdf_text", text, profile, problem: problems.join("; ") }));
}
const cvBytes = (f) => new Uint8Array(fs.readFileSync(new URL("../data/cvs/" + f, import.meta.url)));

test("all 60 CVs in upload order: 55 people, 3 duplicates, 1 update, 1 older CV kept aside", async () => {
  const outcomes = {};
  for (const f of FILES.map((x) => x.file).sort()) {
    const m = FILES.find((x) => x.file === f);
    const r = await uploadCv(f, { ideal: m.ideal, text: TEXTS[f].text, bytes: cvBytes(f) });
    outcomes[f] = r.outcome;
  }
  const count = (o) => Object.values(outcomes).filter((x) => x === o).length;
  assert.equal(count("new"), 55);
  assert.equal(count("duplicate"), 3);
  assert.equal(count("updated"), 1);
  assert.equal(count("older_version"), 1);
  assert.equal(outcomes["Omar_Haddad_CV.pdf"], "duplicate");          // byte-identical file
  assert.equal(outcomes["Valentina_Rojas_CV.pdf"], "duplicate");      // same CV, other format
  assert.equal(outcomes["Mariana_Silva_CV.pdf"], "duplicate");        // other email, same phone
  assert.equal(outcomes["Ali-Raza-Resume.docx"], "updated");          // newer CV replaces older
  assert.equal(outcomes["Hira_Qureshi_CV.docx"], "older_version");    // older CV arrived after the newer one
  assert.equal((await one("select count(*)::int n from candidates")).n, 55);
  const mariana = await one("select emails from candidates where full_name = 'Mariana Silva'");
  assert.equal(mariana.emails.length, 2, "both of Mariana's emails are remembered");
  const ali = await one("select v.file_name from candidates c join cv_versions v on v.id = c.active_version_id where c.full_name = 'Ali Raza'");
  assert.equal(ali.file_name, "Ali-Raza-Resume.docx");
  const hira = await one("select v.file_name from candidates c join cv_versions v on v.id = c.active_version_id where c.full_name = 'Hira Qureshi'");
  assert.equal(hira.file_name, "Hira Qureshi - Automation Engineer.pdf");
  assert.equal((await one("select count(*)::int n from cv_versions where not is_active")).n, 2, "old CVs are kept as history, not searched");
});

test("search reads the database: the 10 questions score 10/10", async () => {
  const row = await one(S.SQL_LOAD_CANDIDATES);
  assert.equal(row.candidates.length, 55);
  let pass = 0;
  for (const t of QUESTIONS) {
    const r = search(parseQuestionRules(t.question), row.candidates);
    const got = r.matches.map((m) => m.name).sort();
    if (t.no_match ? r.no_match : JSON.stringify(got) === JSON.stringify(t.expected)) pass++;
  }
  assert.equal(pass, 10);
  await one(S.sqlSaveTestRun(pass, 10, QUESTIONS.map((x) => ({ n: x.n, pass: true }))));
});

test("unreadable files are flagged and alerted, never skipped silently", async () => {
  const r = await uploadCv("blank-scan.pdf", { ideal: {}, text: "", bytes: new Uint8Array([37, 80, 68, 70, 1, 2, 3]) });
  assert.equal(r.outcome, "unreadable");
  assert.equal((await one("select count(*)::int n from alerts where title = 'CV could not be read'")).n, 1);
  const p = (await one("select portal_data() as d")).d;
  assert.ok(p.flagged_files.some((f) => f.file === "blank-scan.pdf" && f.outcome === "unreadable"));
  const row = await one(S.SQL_LOAD_CANDIDATES);
  assert.equal(row.unreadable, 1, "the bot tells the recruiter 1 CV is not searched");
});

test("a name with quotes and SQL in it is stored as plain text", async () => {
  const m = FILES.find((x) => x.file === "Resume - Piotr Nowak.docx");
  const evil = "O'Brien'); drop table candidates;--";
  const text = TEXTS[m.file].text.replace(/Piotr Nowak/g, evil).replace(/piotr\.nowak/g, "obrien");
  const ideal = { ...m.ideal, full_name: evil, email: "", phone: "+1 555 000 1111" };
  const reg = await one(S.sqlRegisterFile({ file_name: "evil.docx", file_hash: "evil", mime: "x", size_bytes: 1 }));
  const { profile } = validateProfile(ideal, text + "\n+1 555 000 1111");
  await one(S.sqlIngest({ file_id: reg.file_id, file_name: "evil.docx", text, profile }));
  assert.equal((await one(`select count(*)::int n from candidates where full_name = ${"'" + evil.replace(/'/g, "''") + "'"}`)).n, 1);
});

let role, item, item2;
const TRANSCRIPT = fs.readFileSync(new URL("../data/transcripts/01-brightpath-growth-ghl-specialist.txt", import.meta.url), "utf8");
const AI_JD = {
  title: "GoHighLevel Automation Specialist", client_company: "Brightpath Growth", client_contact: "Dana Whitfield", client_email: "dana@brightpathgrowth.example",
  summary: "Run GoHighLevel for a dental marketing agency.", responsibilities: ["Set up sub-accounts"],
  must_haves: [{ text: "3+ years GoHighLevel", term: "GoHighLevel", kind: "skill", min_years: 3, quote: "Let's say three years minimum" }],
  nice_to_haves: [{ text: "Arabic", term: "Arabic", kind: "language", min_years: 0, level: "any", quote: "if they speak Arabic, that's a big plus" }],
  hours: "9-1 ET", pay: "$15-22/h",
};

test("call notes -> role (same notes twice = one role) -> approve once, with the right token only", async () => {
  const meta = transcriptMeta("01-brightpath.txt", TRANSCRIPT);
  const v = validateJd(AI_JD, TRANSCRIPT);
  const args = { meta, jd: v.jd, requirements: v.requirements, warnings: v.warnings, understood: v.understood, slug: roleSlug(v.jd), transcript: TRANSCRIPT };
  role = await one(S.sqlCreateRole(args));
  assert.equal(role.is_new, true);
  const again = await one(S.sqlCreateRole(args));
  assert.equal(again.is_new, false);
  assert.equal(again.id, role.id);
  assert.equal((await one(S.sqlDecideRole(role.id, "wrong-token", "approve", "U_EVE"))).changed, false);
  const ok = await one(S.sqlDecideRole(role.id, role.approval_token, "approve", "U_SAM"));
  assert.equal(ok.changed, true);
  const twice = await one(S.sqlDecideRole(role.id, role.approval_token, "approve", "U_SAM"));
  assert.equal(twice.changed, false);
  assert.equal(twice.current.approved_by, "U_SAM");
  const mail = clientJdEmail(v.jd, settings);
  assert.equal((await q(S.sqlQueueClientJd(role.id, v.jd.client_email, mail.subject, mail.html))).length, 1);
  assert.equal((await q(S.sqlQueueClientJd(role.id, v.jd.client_email, mail.subject, mail.html))).length, 0, "JD email queued once");
});

test("shortlist saved once; candidate approved once -> pipeline + 3 queued emails", async () => {
  const row = await one(S.SQL_LOAD_CANDIDATES);
  const r = search(role.requirements, row.candidates, { mode: "shortlist" });
  const saved = await one(S.sqlSaveShortlist(role.id, r.matches));
  assert.equal(saved.items.length, 5);
  assert.equal((await one(S.sqlSaveShortlist(role.id, r.matches))).items.length, 5);
  item = saved.items[0]; item2 = saved.items[1];
  const ctx = await one(S.sqlCandidateContext(item.id));
  assert.ok(ctx.email && ctx.cv_label);
  const mails = planOutreach({ role: { id: role.id, title: ctx.title, jd: ctx.jd }, cand: { candidate_id: ctx.candidate_id, name: ctx.name, email: ctx.email, reason1: ctx.reason1 }, settings });
  const res = await one(S.sqlDecideCandidate(item.id, item.approval_token, "approve", "U_SAM", mails));
  assert.equal(res.changed, true);
  assert.equal(res.queued, 3);
  const dbl = await one(S.sqlDecideCandidate(item.id, item.approval_token, "approve", "U_SAM", mails));
  assert.equal(dbl.changed, false, "a double click does nothing");
  assert.equal((await one("select count(*)::int n from messages where kind like 'outreach%'")).n, 3);
  await one(S.sqlSaveGhlIds(res.pipeline_id, ctx.candidate_id, "ghl-contact-1", "ghl-opp-1"));
  const skip = await one(S.sqlDecideCandidate(saved.items[4].id, saved.items[4].approval_token, "skip", "U_SAM", []));
  assert.equal(skip.changed, true);
});

test("sender: due emails go to the test inbox; email 1 moves the candidate to Contacted", async () => {
  const due = await q(S.sqlClaimDue());
  assert.deepEqual(due.map((m) => m.kind).sort(), ["client_jd", "outreach_1"]);
  assert.ok(due.every((m) => m.sent_to === "me@test.example" && m.sent_subject.startsWith("[TEST for ")));
  for (const m of due) {
    const r = await one(S.sqlMarkSent(m.id, "g-" + m.id, "thread-" + m.kind));
    if (m.kind === "outreach_1") { assert.equal(r.moved_to_contacted, true); assert.equal(r.ghl_opportunity_id, "ghl-opp-1"); }
  }
  assert.equal((await q(S.sqlClaimDue())).length, 0, "nothing sent twice");
});

test("a reply stops the sequence; out-of-office does not", async () => {
  assert.ok(normalizeReply({ id: "x", threadId: "thread-outreach_1", from: "a@b.c", subject: "Out of Office: back Monday" }).skip);
  const ev = normalizeReply({ id: "r1", threadId: "thread-outreach_1", from: "candidate@x.example", subject: "Re: Remote role" });
  const r = await one(S.sqlReply(ev));
  assert.equal(r.stopped, true);
  assert.equal(r.cancelled, 2);
  assert.equal(r.ghl_opportunity_id, "ghl-opp-1");
  assert.equal((await one(S.sqlReply(ev))).stopped, false, "second reply changes nothing");
  await db.exec("update messages set send_at = now() - interval '1 minute' where kind like 'outreach%'");
  assert.equal((await q(S.sqlClaimDue())).length, 0, "emails 2 and 3 never go out");
  assert.equal((await one("select stage from pipeline")).stage, "Replied");
  const client = await one(S.sqlReply(normalizeReply({ id: "r2", threadId: "thread-client_jd", from: "dana@x", subject: "Re: JD" })));
  assert.equal(client.kind, "client_jd");
  assert.equal(client.stopped, false);
});

test("failed emails retry, then alert once", async () => {
  const ctx = await one(S.sqlCandidateContext(item2.id));
  const mails = planOutreach({ role: { id: role.id, title: ctx.title, jd: ctx.jd }, cand: { candidate_id: ctx.candidate_id, name: ctx.name, email: ctx.email, reason1: ctx.reason1 }, settings });
  await one(S.sqlDecideCandidate(item2.id, item2.approval_token, "approve", "U_SAM", mails));
  let last;
  for (let i = 0; i < 3; i++) {
    await db.exec("update messages set send_at = now() - interval '1 second' where status = 'pending' and kind = 'outreach_1'");
    const [m] = await q(S.sqlClaimDue());
    last = await one(S.sqlMarkFailed(m.id, "Gmail is down"));
  }
  assert.equal(last.status, "failed");
  assert.equal(last.alert, true);
});

test("watchdog: stuck files, silent candidates closed, each problem reported once", async () => {
  await db.exec("insert into cv_files (file_name, file_hash, received_at) values ('stuck.pdf', 'h-stuck', now() - interval '1 hour')");
  await db.exec(`update pipeline set stage = 'Contacted', replied_at = null where id = (select pipeline_id from messages where status = 'failed' limit 1)`);
  await db.exec(`update messages set status = 'sent', sent_at = now() - interval '9 days' where pipeline_id = (select pipeline_id from messages where status = 'failed' limit 1)`);
  const rows = await q(S.sqlWatchdog());
  assert.ok(rows.some((r) => r.title === "CV stuck while reading"));
  assert.ok(rows.some((r) => r.title === "No reply after the full sequence"));
  assert.ok((await q(S.sqlWatchdog())).every((r) => r.title !== "CV stuck while reading"), "reported once");
  assert.equal((await one("select count(*)::int n from pipeline where stage = 'Closed - No Response'")).n, 1);
  const sync = await one(S.sqlSyncStages([{ opportunity_id: "ghl-opp-1", stage: "Interviewing" }]));
  assert.equal(sync.updated, 1);
});

test("portal_data has everything the portal shows", async () => {
  const d = (await one("select portal_data() as d")).d;
  assert.equal(d.roles.length, 1);
  assert.equal(d.roles[0].shortlist.length, 5);
  assert.ok(d.roles[0].shortlist.every((s) => s.cv && s.reason1 && s.reason2));
  assert.ok(d.pipeline.some((p) => p.stage === "Interviewing"));
  assert.equal(d.cv_bank.people, 56);
  assert.equal(d.last_test.score, 10);
  assert.equal(d.status.test_mode, true);
  assert.ok(d.flagged_files.some((f) => f.outcome === "older_version"));
});
