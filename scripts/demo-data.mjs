// Builds a realistic demo state in an in-memory Postgres (PGlite) with the same code the
// workflows run: 60 CVs + 2 unreadable files, 5 roles from the call notes, approvals,
// shortlists, outreach, replies and stage moves. Used by `npm run demo` (no accounts needed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "../lib/sql.mjs";
import { hashText } from "../lib/util.mjs";
import { toBase64, textQuality } from "../lib/files.mjs";
import { validateProfile } from "../lib/profile.mjs";
import { search, parseQuestionRules } from "../lib/search.mjs";
import { validateJd, transcriptMeta, roleSlug, clientJdEmail } from "../lib/jd.mjs";
import { planOutreach } from "../lib/outreach.mjs";
import { gradeRun } from "../lib/testrun.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

export async function buildDemo(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  const one = async (sql) => (await q(sql))[0];
  await db.exec(fs.readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8"));
  await db.exec("update settings set value = 'me@test.example' where key = 'test_recipient'");
  const settings = await one(S.SQL_SETTINGS);
  const FILES = read("data/ground-truth/cv-files.json"), TEXTS = read("data/ground-truth/cv-texts.json"), JDS = read("data/ground-truth/ideal-jds.json");
  const day = (d, h = 10) => new Date(Date.UTC(2026, 11, d, h - 2, 0)).toISOString();

  // 1. CVs, in upload order, 13-14 Dec
  const names = FILES.map((f) => f.file).sort();
  for (const [i, f] of names.entries()) {
    const m = FILES.find((x) => x.file === f);
    const bytes = fs.readFileSync(path.join(ROOT, "data/cvs", f));
    const at = new Date(Date.UTC(2026, 11, 13, 8, 0) + i * 9 * 60000).toISOString();
    const reg = await one(S.sqlRegisterFile({ file_name: f, file_hash: hashText(toBase64(new Uint8Array(bytes))), mime: "x", size_bytes: bytes.length }));
    await db.exec(`update cv_files set received_at = '${at}' where id = '${reg.file_id}'`);
    if (reg.same_file_id) { await one(S.sqlFileIsCopy(reg.file_id, reg)); continue; }
    const { profile } = validateProfile(m.ideal, TEXTS[f].text, { fallbackDate: at, fileName: f });
    await one(S.sqlIngest({ file_id: reg.file_id, file_name: f, received_at: at, read_by_ocr: TEXTS[f].method === "ocr", read_method: TEXTS[f].method, text: TEXTS[f].text, profile }));
  }
  for (const [f, why] of [["blurry-phone-photo-CV.pdf", "Scanned CV: the AI could not read enough text from the image (almost no text (scanned image or empty file))."], ["old-word-format-CV.doc", "Old Word format (.doc). Save it as .docx or PDF and upload again."]]) {
    const reg = await one(S.sqlRegisterFile({ file_name: f, file_hash: hashText(f), mime: "x", size_bytes: 1 }));
    await one(S.sqlFileProblem(reg.file_id, f, "unreadable", why));
  }

  // 2. roles from the call notes (15-16 Dec); Hartwell still waiting in Slack
  const roles = {};
  for (const [i, f] of Object.keys(JDS).entries()) {
    const transcript = fs.readFileSync(path.join(ROOT, "data/transcripts", f), "utf8");
    const v = validateJd(JDS[f], transcript);
    const r = await one(S.sqlCreateRole({ meta: transcriptMeta(f, transcript), jd: v.jd, requirements: v.requirements, warnings: v.warnings, understood: v.understood, slug: roleSlug(v.jd), transcript }));
    await db.exec(`update roles set created_at = '${day(15 + (i > 2 ? 1 : 0), 9 + i)}', slack_channel = 'C0DEMO', slack_ts = '17000${i}.1' where id = '${r.id}'`);
    roles[f.slice(0, 2)] = r;
  }
  const users = { "01": "U_SAM", "02": "U_SAM", "03": "U_RANA", "04": "U_RANA" };
  const items = {};
  for (const [k, user] of Object.entries(users)) {
    const r = roles[k];
    await one(S.sqlDecideRole(r.id, r.approval_token, "approve", user));
    const mail = clientJdEmail(r.jd, settings);
    await q(S.sqlQueueClientJd(r.id, r.jd.client_email, mail.subject, mail.html));
    const bank = await one(S.SQL_LOAD_CANDIDATES);
    const res = search(r.requirements, bank.candidates, { mode: "shortlist", budgetMax: r.jd.budget_max });
    items[k] = (await one(S.sqlSaveShortlist(r.id, res.matches))).items;
  }

  // 3. recruiter decisions and what happened next
  const plan = [
    ["01", "Omar Haddad", "approve", "Interviewing", true], ["01", "Youssef El-Masri", "approve", "Contacted", false], ["01", "Lina Saad", "approve", "Submitted to Client", true],
    ["01", "Carlos Mendoza", "skip"],
    ["02", "Lucía Ramírez", "approve", "Placed", true], ["02", "Valentina Rojas", "approve", "Contacted", false],
    ["03", "Santiago López", "approve", "Replied", true], ["03", "Ali Raza", "approve", "Outreach Approved", false], ["03", "Rafael Souza", "skip"],
    ["04", "Nicole Garcia", "approve", "Closed - No Response", false], ["04", "Mariana Silva", "approve", "Interviewing", true],
  ];
  for (const [k, name, decision, stage, replied] of plan) {
    const it = items[k].find((x) => x.name === name);
    const ctx = await one(S.sqlCandidateContext(it.id));
    const mails = decision === "approve" ? planOutreach({ role: { id: ctx.role_id, title: ctx.title, jd: ctx.jd }, cand: { candidate_id: ctx.candidate_id, name: ctx.name, email: ctx.email, reason1: ctx.reason1 }, settings, now: new Date(day(16, 11)) }) : [];
    const d = await one(S.sqlDecideCandidate(it.id, it.approval_token, decision, k === "03" || k === "04" ? "U_RANA" : "U_SAM", mails));
    if (decision !== "approve") continue;
    await one(S.sqlSaveGhlIds(d.pipeline_id, ctx.candidate_id, "demo-c-" + it.rank + k, "demo-o-" + it.rank + k));
    if (stage === "Outreach Approved") continue;
    const sentKinds = stage === "Closed - No Response" ? ["outreach_1", "outreach_2", "outreach_3"] : replied ? ["outreach_1"] : ["outreach_1"];
    await db.exec(`update messages set status = 'sent', sent_at = send_at, sent_to = 'me@test.example', thread_id = 'demo-' || id where pipeline_id = '${d.pipeline_id}' and kind in (${sentKinds.map((x) => `'${x}'`).join(",")})`);
    await db.exec(`update pipeline set stage = 'Contacted' where id = '${d.pipeline_id}'`);
    if (replied) {
      const t = await one(`select thread_id from messages where pipeline_id = '${d.pipeline_id}' and kind = 'outreach_1'`);
      await one(S.sqlReply({ thread_id: t.thread_id }));
    }
    await db.exec(`update pipeline set stage = '${stage}', stage_changed_at = '${day(17, 15)}' where id = '${d.pipeline_id}'`);
  }
  await db.exec("update messages set status = 'sent', sent_at = send_at, sent_to = 'me@test.example' where kind = 'client_jd'");
  await db.exec("insert into heartbeats (name, last_run_at) values ('sender', now()) on conflict (name) do update set last_run_at = now()");

  // 4. a saved test run (backup parser: what the bot scores with Gemini switched off)
  const T = read("data/test-questions.json").questions;
  const bank = await one(S.SQL_LOAD_CANDIDATES);
  const answers = T.map((t) => { const r = search(parseQuestionRules(t.question), bank.candidates); return { ...r, how: "backup rules (demo, no AI)" }; });
  const run = gradeRun(T, answers);
  await one(S.sqlSaveTestRun(run.score, run.total, run.details));
  return { roles, settings };
}

// In demo mode the "bot" is the same search code with the backup parser (no Gemini, no n8n).
export function demoN8n(db) {
  return async (hook, body) => {
    if (hook !== "aa-rc-ask-api") return { ok: false, error: "This is the demo: uploads and new roles go through n8n on the live site." };
    const bank = (await db.query(S.SQL_LOAD_CANDIDATES)).rows[0];
    const r = search(parseQuestionRules(body.question), bank.candidates);
    return { ok: true, question: body.question, understood: r.understood, how: "backup rules (demo, no AI)", no_match: r.no_match, message: r.message,
      matches: r.matches.map((m) => ({ name: m.name, score: m.score, reason1: m.reason1, reason2: m.reason2, cv: m.cv })),
      close: r.close.map((m) => ({ name: m.name, score: m.score, reason2: m.reason2 })), unreadable: bank.unreadable };
  };
}
