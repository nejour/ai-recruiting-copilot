// Builds the n8n workflow files in n8n/ from the tested code in lib/.
//   node scripts/build-workflows.mjs
// Code nodes get the exact functions from lib/*.mjs pasted in, so what the tests
// check is what n8n runs. Re-run after changing anything in lib/.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import * as SQL from "../lib/sql.mjs";
import { suffixWorkflow } from "./export-code-nodes.mjs";
import { layoutCvIntake } from "./layout-rc1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "n8n");
const PREFIX = "AA-";

// ---------- credentials (you pick the real ones after import) ----------
export const CRED = {
  postgres: { postgres: { id: "qy9GPRfPZaw8ItZb", name: "AA-RC Supabase" } },
  gemini: { httpHeaderAuth: { id: "1SpvFffNw8pXsfh9", name: "AA-RC Gemini key" } },
  slack: { httpHeaderAuth: { id: "aaRcSlackBot0001", name: "AA-RC Slack bot token" } },
  ghl: { httpHeaderAuth: { id: "aaRcGhlKey000001", name: "AA-RC GHL Private Integration" } },
  secret: { httpHeaderAuth: { id: "Eh3axdnXwADc4lNI", name: "AA-RC Webhook Secret" } },
  gmail: { gmailOAuth2: { id: "aaRcGmail0000001", name: "AA-RC Gmail" } },
};

// ---------- lib code for Code nodes ----------
const LIBS = {
  util: ["lib/util.mjs", []], taxonomy: ["lib/taxonomy.mjs", []], files: ["lib/files.mjs", ["util"]],
  profile: ["lib/profile.mjs", ["util", "taxonomy"]], search: ["lib/search.mjs", ["util", "taxonomy"]],
  jd: ["lib/jd.mjs", ["util", "taxonomy", "search"]], slack: ["lib/slack.mjs", ["jd", "util"]],
  outreach: ["lib/outreach.mjs", ["util"]], human: ["lib/human.mjs", ["util"]], ghl: ["lib/ghl.mjs", ["util"]],
  sql: ["lib/sql.mjs", ["util"]],
};
function libSource(name) {
  return fs.readFileSync(path.join(ROOT, LIBS[name][0]), "utf8")
    .split("\n").filter((l) => !/^import\s/.test(l)).map((l) => l.replace(/^export\s+/, "")).join("\n");
}
function withDeps(list) {
  const out = [];
  const visit = (n) => { if (out.includes(n)) return; for (const d of LIBS[n][1]) visit(d); out.push(n); };
  ["util", ...list].forEach(visit);
  return out;
}
function code(libs, body) {
  const parts = withDeps(libs).map((l) => `// ===== from ${LIBS[l][0]} (tested in tests/) =====\n` + libSource(l));
  return parts.join("\n\n") + "\n\n// ===== this step =====\n" + body.trim() + "\n";
}

// ---------- tiny workflow builder ----------
const uuid = (seed) => {
  const h = crypto.createHash("sha1").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
class WF {
  constructor(name) { this.name = PREFIX + name; this.nodes = []; this.connections = {}; }
  add(name, type, typeVersion, parameters, [col, row], extra = {}) {
    if (this.nodes.some((n) => n.name === name)) throw new Error(`duplicate node ${name} in ${this.name}`);
    this.nodes.push({ parameters, id: uuid(this.name + name), name, type, typeVersion, position: [Math.round(col * 260), Math.round(row * 200)], ...extra });
    return name;
  }
  link(from, to, output = 0) {
    for (const n of [from, to]) if (!this.nodes.some((x) => x.name === n)) throw new Error(`unknown node ${n} in ${this.name}`);
    this.connections[from] ??= { main: [] };
    while (this.connections[from].main.length <= output) this.connections[from].main.push([]);
    this.connections[from].main[output].push({ node: to, type: "main", index: 0 });
  }
  chain(...names) { for (let i = 0; i < names.length - 1; i++) this.link(names[i], names[i + 1]); }
  sticky(text, [col, row], width = 560, height = 260, color = 7) {
    this.nodes.push({ parameters: { content: text, height, width, color }, id: uuid(this.name + text.slice(0, 40)), name: "Note " + this.nodes.length, type: "n8n-nodes-base.stickyNote", typeVersion: 1, position: [Math.round(col * 260 - 40), Math.round(row * 200 - 60)] });
  }
  toJSON() {
    return { name: this.name, nodes: this.nodes, connections: this.connections, active: false,
      settings: { executionOrder: "v1", saveManualExecutions: true, callerPolicy: "workflowsFromSameOwner" }, tags: [], meta: { templateCredsSetupCompleted: false }, pinData: {} };
  }
}

const S = "$('Load settings').first().json";
const N = {
  webhook: (wf, name, pathName, pos, { auth = false, respond = "responseNode", raw = false } = {}) =>
    wf.add(name, "n8n-nodes-base.webhook", 2, {
      httpMethod: "POST", path: pathName, responseMode: respond, ...(auth ? { authentication: "headerAuth" } : {}),
      options: raw ? { rawBody: true } : {},
    }, pos, { webhookId: uuid("hook" + pathName), ...(auth ? { credentials: CRED.secret } : {}) }),
  settings: (wf, pos, extra = {}) =>
    wf.add("Load settings", "n8n-nodes-base.postgres", 2.5, { operation: "executeQuery", query: SQL.SQL_SETTINGS, options: {} }, pos,
      { credentials: CRED.postgres, executeOnce: true, ...extra }),
  pg: (wf, name, query, pos, extra = {}) =>
    wf.add(name, "n8n-nodes-base.postgres", 2.5, { operation: "executeQuery", query, options: {} }, pos, { credentials: CRED.postgres, ...extra }),
  code: (wf, name, src, pos, extra = {}) => wf.add(name, "n8n-nodes-base.code", 2, { jsCode: src }, pos, extra),
  codeEach: (wf, name, src, pos, extra = {}) => wf.add(name, "n8n-nodes-base.code", 2, { mode: "runOnceForEachItem", jsCode: src }, pos, extra),
  respond: (wf, name, pos) => wf.add(name, "n8n-nodes-base.respondToWebhook", 1.1, {
    respondWith: "json", responseBody: "={{ JSON.stringify($json.body) }}", options: { responseCode: "={{ $json.code || 200 }}" },
  }, pos),
  ifTrue: (wf, name, expr, pos) => wf.add(name, "n8n-nodes-base.if", 2.2, {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
      conditions: [{ id: uuid(wf.name + name + "c"), leftValue: expr, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
      combinator: "and",
    }, looseTypeValidation: true, options: {},
  }, pos),
  route: (wf, name, rules, pos, fallback = "Other") => wf.add(name, "n8n-nodes-base.switch", 3.2, {
    rules: { values: rules.map(([label, expr]) => ({
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [{ id: uuid(wf.name + name + label), leftValue: expr, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
        combinator: "and",
      }, renameOutput: true, outputKey: label,
    })) },
    looseTypeValidation: true, options: { fallbackOutput: "extra", renameFallbackOutput: fallback },
  }, pos),
  noop: (wf, name, pos) => wf.add(name, "n8n-nodes-base.noOp", 1, {}, pos),
  http: (wf, name, { method = "POST", url, body = null, cred = null, headers = [], query = null, soft = false, errOut = false, retry = 2, timeout = 30000 }, pos, extra = {}) =>
    wf.add(name, "n8n-nodes-base.httpRequest", 4.2, {
      method, url,
      ...(cred ? { authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth" } : {}),
      ...(query ? { sendQuery: true, queryParameters: { parameters: query } } : {}),
      ...(headers.length ? { sendHeaders: true, headerParameters: { parameters: headers } } : {}),
      ...(body ? { sendBody: true, specifyBody: "json", jsonBody: body } : {}),
      options: { timeout },
    }, pos, {
      ...(cred ? { credentials: cred } : {}),
      ...(retry > 1 ? { retryOnFail: true, maxTries: retry, waitBetweenTries: method === "POST" && /gemini/i.test(name) ? 5000 : 2000 } : {}),
      ...(errOut ? { onError: "continueErrorOutput" } : soft ? { onError: "continueRegularOutput" } : {}),
      ...extra,
    }),
  // Gemini: generateContent with a JSON body built in the previous Code node. Errors go to output 2.
  gemini: (wf, name, bodyExpr, pos) => N.http(wf, name, {
    url: `={{ ${S}.gemini_api_base }}/models/{{ ${S}.gemini_model }}:generateContent`, body: bodyExpr, cred: CRED.gemini, errOut: true, retry: 3, timeout: 120000,
  }, pos),
  // Slack Web API (chat.postMessage / chat.update) with the bot token.
  slack: (wf, name, apiMethod, bodyExpr, pos, { soft = false, errOut = false } = {}) => N.http(wf, name, {
    url: `={{ ${S}.slack_api_base }}/${apiMethod}`, body: bodyExpr, cred: CRED.slack, soft, errOut,
    headers: [{ name: "Content-Type", value: "application/json; charset=utf-8" }],
  }, pos),
  // reply only to the person who clicked / asked (Slack response_url)
  ephemeral: (wf, name, pos) => N.http(wf, name, { url: "={{ $json.response_url }}", body: "={{ JSON.stringify($json.eph) }}", soft: true, retry: 1 }, pos),
  ghl: (wf, name, method, urlExpr, bodyExpr, pos, { query = null, soft = true } = {}) => N.http(wf, name, {
    method, url: urlExpr, body: bodyExpr, cred: CRED.ghl, query, soft, retry: 3,
    headers: [{ name: "Version", value: "2021-07-28" }, { name: "Accept", value: "application/json" }],
  }, pos),
  gmailSend: (wf, name, to, subject, html, pos, extra = {}) => wf.add(name, "n8n-nodes-base.gmail", 2.1, {
    sendTo: to, subject, emailType: "html", message: html,
    options: { appendAttribution: false, senderName: `={{ ${S}.recruiter_name ? ${S}.recruiter_name + ' (' + ${S}.agency_name + ')' : 'Recruiting' }}` },
  }, pos, { credentials: CRED.gmail, webhookId: uuid(wf.name + name), ...extra }),
};
const GHL = `{{ ${S}.ghl_api_base }}`;

// Slack alert; if Slack itself fails, the same text goes by email.
function alertPair(wf, name, textExpr, [col, row]) {
  N.slack(wf, name, "chat.postMessage", `={{ JSON.stringify({ channel: ${S}.slack_channel, text: ${textExpr} }) }}`, [col, row], { errOut: true });
  N.gmailSend(wf, name + " (email backup)", `={{ ${S}.alert_email }}`, `=[AA-RC alert] ${name}`,
    `={{ '<pre style="font:14px/1.5 monospace;white-space:pre-wrap">' + String(${textExpr}).replace(/</g,'&lt;') + '</pre><p>Slack could not be reached, so this alert came by email.</p>' }}`, [col + 1, row + 0.6]);
  wf.link(name, name + " (email backup)", 1);
  return name;
}
// Slack answers 200 even on errors ({ok:false}); this turns that into a real error.
const SLACK_OK = (what) => `if ($json.ok === false) throw new Error('Slack refused to ${what}: ' + $json.error + ($json.error === 'not_in_channel' || $json.error === 'channel_not_found' ? ' (invite the bot to the channel: /invite @AA Recruiting Copilot)' : ''));`;
const PICK = "const pick = (n) => { try { return $(n).first().json; } catch (e) { return null; } };";

// =====================================================================
// 1. CV intake
// =====================================================================
function cvIntake() {
  const wf = new WF("RC-1 CV Intake");
  wf.sticky("## 1. CV Intake: every CV becomes searchable\nPOST a file (form field **file**) to the webhook, with the `X-AA-Secret` header. The portal's *Upload CVs* page and `npm run upload:cvs` both do this.\n\n1. Word: read in code. PDF: n8n's *Extract from File*. Scans and photos: Gemini reads them (OCR).\n2. Gemini returns the facts as JSON; **code drops anything not written in the CV** and computes years from job dates.\n3. One database function decides: new person, **updated CV (replaces the old one)**, duplicate, or older CV (kept aside).\n4. **Unreadable files are flagged** in Slack and the portal, never skipped.", [0, -2.1], 900, 330, 5);
  N.webhook(wf, "CV upload", "aa-rc-cv", [0, 0], { auth: true });
  N.code(wf, "Read the file", code(["files", "sql"], `
const item = $input.first();
const body = item.json.body || {};
const key = Object.keys(item.binary || {})[0];
if (!key) return [{ json: { ok: false, code: 400, body: { ok: false, error: 'No file attached. Send the CV as form field "file".' } } }];
const meta = item.binary[key];
const bytes = new Uint8Array(await this.helpers.getBinaryDataBuffer(0, key));
const file_name = cleanText(body.file_name || meta.fileName, 200) || 'cv';
const k = detectKind(file_name, meta.mimeType, bytes);
const b64 = toBase64(bytes);
const file_hash = hashText(b64);
let text = null, read_error = null;
if (k.kind === 'docx') { try { text = docxText(bytes); } catch (e) { read_error = e.message; } }
return [{
  json: { ok: true, file_name, kind: k.kind, why: k.why || null, mime: k.mime, size: bytes.length, file_hash, text, read_error,
    b64: k.kind === 'pdf' || k.kind === 'image' ? b64 : null, received_at: new Date().toISOString(),
    sql_register: sqlRegisterFile({ file_name, file_hash, mime: k.mime, size_bytes: bytes.length }) },
  binary: { cv: meta },
}];`), [1, 0]);
  N.ifTrue(wf, "Got a file?", "={{ $json.ok }}", [2, 0]);
  N.settings(wf, [3, 0]);
  N.pg(wf, "Register file", "={{ $('Read the file').first().json.sql_register }}", [4, 0]);
  N.ifTrue(wf, "Exact same file already read?", "={{ !!$json.same_file_id }}", [5, 0]);
  N.code(wf, "Same file: build SQL", code(["sql"], `return [{ json: { sql: sqlFileIsCopy($json.file_id, $json) } }];`), [6, -1]);
  N.pg(wf, "Save as same file", "={{ $json.sql }}", [7, -1]);
  N.route(wf, "What kind of file?", [
    ["Word", "={{ $('Read the file').first().json.kind === 'docx' }}"],
    ["PDF", "={{ $('Read the file').first().json.kind === 'pdf' }}"],
    ["Image", "={{ $('Read the file').first().json.kind === 'image' }}"],
  ], [6, 0.5], "Not supported");
  N.code(wf, "Attach the PDF again", `return [{ json: $json, binary: { cv: $('Read the file').first().binary.cv } }];`, [7, 0.5]);
  wf.add("Extract PDF text", "n8n-nodes-base.extractFromFile", 1, { operation: "pdf", binaryPropertyName: "cv", options: { joinPages: true } }, [8, 0.5], { onError: "continueRegularOutput" });
  N.code(wf, "Check the text", code(["files", "profile"], `
const f = $('Read the file').first().json;
const reg = $('Register file').first().json;
let text = '', method = null, problem = null;
if (f.kind === 'docx') { if (f.read_error) problem = 'The Word file could not be opened: ' + f.read_error; else { text = f.text || ''; method = 'docx'; } }
else if (f.kind === 'pdf') { text = String($input.first().json.text || ''); method = 'pdf_text'; }
else if (f.kind === 'image') { method = 'image'; }
else problem = f.why || 'This file type is not supported.';
let route;
if (problem) route = 'problem';
else if (textQuality(text).ok) route = 'facts';
else if (f.b64) route = 'ocr';
else { route = 'problem'; problem = 'The file has almost no text (' + textQuality(text).why + ').'; }
return [{ json: { route, text, read_method: method, problem, status: 'unreadable', file_id: reg.file_id,
  facts_body: route === 'facts' ? geminiProfileRequest({ text }) : null,
  ocr_body: route === 'ocr' ? geminiOcrRequest(f.b64, f.kind === 'pdf' ? 'application/pdf' : f.mime) : null } }];`), [9, 0.5]);
  N.route(wf, "Next step", [["Read facts", "={{ $json.route === 'facts' }}"], ["Scan: OCR first", "={{ $json.route === 'ocr' }}"]], [10, 0.5], "Problem");
  N.gemini(wf, "Gemini: read the scan (OCR)", "={{ JSON.stringify($json.ocr_body) }}", [11, 1.4]);
  N.code(wf, "Check the scan text", code(["files", "profile"], `
const base = $('Check the text').first().json;
let t = '';
try { t = geminiText($input.first().json); } catch (e) { t = ''; }
const q = textQuality(t);
const ok = t.trim() !== 'UNREADABLE' && q.ok;
return [{ json: { route: ok ? 'facts' : 'problem', text: t, read_method: 'ocr', file_id: base.file_id, status: 'unreadable',
  problem: ok ? null : 'Scanned CV: the AI could not read enough text from the image (' + (q.why || 'unreadable') + ').',
  facts_body: ok ? geminiProfileRequest({ text: t }) : null } }];`), [12, 1.4]);
  N.ifTrue(wf, "Scan readable?", "={{ $json.route === 'facts' }}", [13, 1.4]);
  N.gemini(wf, "Gemini: read CV facts", "={{ JSON.stringify($json.facts_body) }}", [14, 0.5]);
  N.code(wf, "Check facts (nothing made up)", code(["profile", "sql"], `
${PICK}
const scan = pick('Check the scan text');
const base = scan && scan.route === 'facts' ? scan : $('Check the text').first().json;
const f = $('Read the file').first().json;
let raw;
try { raw = geminiJson($input.first().json); }
catch (e) { return [{ json: { ok: false, status: 'failed', problem: 'The AI answer could not be used: ' + e.message, file_id: base.file_id } }]; }
const v = validateProfile(raw, base.text, { fallbackDate: f.received_at, fileName: f.file_name });
if (!v.ok) return [{ json: { ok: false, status: 'unreadable', problem: 'Could not find who this CV belongs to: ' + v.problems.join('; '), file_id: base.file_id } }];
const notes = [...v.problems];
if (v.dropped.length) notes.push('ignored because not written in the CV: ' + v.dropped.join(', '));
const payload = { file_id: base.file_id, file_name: f.file_name, received_at: f.received_at, read_by_ocr: base.read_method === 'ocr',
  read_method: base.read_method, text: base.text, profile: v.profile, problem: notes.join('; ') };
return [{ json: { ok: true, sql: sqlIngest(payload), dropped: v.dropped } }];`), [15, 0.5]);
  N.ifTrue(wf, "Person found?", "={{ $json.ok }}", [16, 0.5]);
  N.pg(wf, "Save CV (new / update / duplicate)", "={{ $json.sql }}", [17, 0.2]);
  N.code(wf, "Record the problem", code(["sql"], `
const f = $('Read the file').first().json;
const reg = $('Register file').first().json;
const j = $input.first().json;
const err = j.error && (j.error.message || j.error.description || JSON.stringify(j.error));
const status = err ? 'failed' : (j.status || 'unreadable');
const problem = j.problem || (err ? 'The AI (Gemini) could not be reached: ' + err : 'Unknown problem');
return [{ json: { sql: sqlFileProblem(reg.file_id, f.file_name, status, problem) } }];`), [17, 2]);
  N.pg(wf, "Save problem (flagged)", "={{ $json.sql }}", [18, 2]);
  N.code(wf, "Build the answer", `
${PICK}
const f = $('Read the file').first().json;
const r = $input.first().json;
const scan = pick('Check the scan text');
const ocr = !!(scan && scan.route === 'facts');
const icon = { new: '🆕', updated: '🔄', duplicate: '👯', older_version: '🗂️', unreadable: '⚠️', failed: '🚨' }[r.outcome] || 'ℹ️';
const bad = r.outcome === 'unreadable' || r.outcome === 'failed';
const text = icon + ' *' + f.file_name + '*' + (r.full_name ? ' → ' + r.full_name : '') + ': ' + r.note
  + (ocr ? '\\n🔍 This CV is a scanned image. The AI read it (OCR): please check the details in the portal.' : '')
  + (bad ? '\\nIt is NOT in search. Ask the candidate for a text PDF or Word file, or upload it again.' : '');
return [{ json: { code: r.outcome === 'failed' ? 502 : 200, notable: r.outcome !== 'new' || ocr, text,
  body: { ok: !bad, file: f.file_name, outcome: r.outcome, person: r.full_name || null, note: r.note, read_by_ocr: ocr } } }];`, [19, 0.5]);
  N.respond(wf, "Answer the uploader", [20, 0.2]);
  N.ifTrue(wf, "Worth telling Slack?", "={{ $json.notable }}", [20, 1]);
  N.slack(wf, "Slack: CV note", "chat.postMessage", `={{ JSON.stringify({ channel: ${S}.slack_channel, text: $('Build the answer').first().json.text }) }}`, [21, 1], { soft: true });

  wf.chain("CV upload", "Read the file", "Got a file?");
  wf.link("Got a file?", "Load settings", 0);
  wf.link("Got a file?", "Answer the uploader", 1);
  wf.chain("Load settings", "Register file", "Exact same file already read?");
  wf.link("Exact same file already read?", "Same file: build SQL", 0);
  wf.link("Exact same file already read?", "What kind of file?", 1);
  wf.chain("Same file: build SQL", "Save as same file", "Build the answer");
  wf.link("What kind of file?", "Check the text", 0);
  wf.link("What kind of file?", "Attach the PDF again", 1);
  wf.link("What kind of file?", "Check the text", 2);
  wf.link("What kind of file?", "Check the text", 3);
  wf.chain("Attach the PDF again", "Extract PDF text", "Check the text", "Next step");
  wf.link("Next step", "Gemini: read CV facts", 0);
  wf.link("Next step", "Gemini: read the scan (OCR)", 1);
  wf.link("Next step", "Record the problem", 2);
  wf.link("Gemini: read the scan (OCR)", "Check the scan text", 0);
  wf.link("Gemini: read the scan (OCR)", "Record the problem", 1);
  wf.link("Check the scan text", "Scan readable?");
  wf.link("Scan readable?", "Gemini: read CV facts", 0);
  wf.link("Scan readable?", "Record the problem", 1);
  wf.link("Gemini: read CV facts", "Check facts (nothing made up)", 0);
  wf.link("Gemini: read CV facts", "Record the problem", 1);
  wf.link("Check facts (nothing made up)", "Person found?");
  wf.link("Person found?", "Save CV (new / update / duplicate)", 0);
  wf.link("Person found?", "Record the problem", 1);
  wf.chain("Save CV (new / update / duplicate)", "Build the answer");
  wf.chain("Record the problem", "Save problem (flagged)", "Build the answer");
  wf.link("Build the answer", "Answer the uploader");
  wf.link("Build the answer", "Worth telling Slack?");
  wf.link("Worth telling Slack?", "Slack: CV note", 0);
  return wf;
}

// =====================================================================
// 2. Call notes -> job description -> Slack for approval
// =====================================================================
function roleIntake() {
  const wf = new WF("RC-2 Call Notes to JD");
  wf.sticky("## 2. Call notes → job description → Slack approval\nPOST `{ file_name, transcript }` (the portal's *Add a role* page does this).\n\n- Gemini drafts the JD. **Every requirement must quote the client**; code checks the quote is really in the notes and flags anything it can't find.\n- The same notes twice = one role.\n- The JD goes to Slack with **Approve / Reject**. Nothing reaches the client until a recruiter clicks Approve (workflow 3).", [0, -1.9], 820, 300, 5);
  N.webhook(wf, "Call notes", "aa-rc-role", [0, 0], { auth: true });
  N.settings(wf, [1, 0]);
  N.code(wf, "Check the call notes", code(["jd", "sql"], `
const b = $('Call notes').first().json.body || {};
const transcript = String(b.transcript || b.text || '').replace(/\\r\\n/g, '\\n').trim().slice(0, 40000);
const file_name = cleanText(b.file_name, 200) || 'pasted call notes';
if (transcript.length < 200) return [{ json: { ok: false, code: 400, body: { ok: false, error: 'The call notes are missing or too short (paste the whole transcript).' } } }];
const meta = transcriptMeta(file_name, transcript);
return [{ json: { ok: true, meta, transcript, sql_find: sqlFindRoleByHash(meta.transcript_hash), jd_body: geminiJdRequest(transcript) } }];`), [2, 0]);
  N.ifTrue(wf, "Notes OK?", "={{ $json.ok }}", [3, 0]);
  N.pg(wf, "Already have this role?", "={{ $json.sql_find }}", [4, 0], { alwaysOutputData: true });
  N.ifTrue(wf, "New notes?", "={{ !$json.id }}", [5, 0]);
  N.code(wf, "Already have it", `return [{ json: { code: 200, body: { ok: true, duplicate: true, role_id: $json.id, title: $json.title, status: $json.status, note: 'These call notes were already turned into a job description. Nothing new was created.' } } }];`, [6, 1]);
  N.gemini(wf, "Gemini: write the JD", "={{ JSON.stringify($('Check the call notes').first().json.jd_body) }}", [6, 0]);
  N.code(wf, "Check the JD (quotes from the call)", code(["jd", "sql", "profile"], `
const c = $('Check the call notes').first().json;
const v = validateJd(geminiJson($input.first().json), c.transcript);
return [{ json: { ...v, sql: sqlCreateRole({ meta: c.meta, jd: v.jd, requirements: v.requirements, warnings: v.warnings, understood: v.understood, slug: roleSlug(v.jd), transcript: c.transcript }) } }];`), [7, 0]);
  N.pg(wf, "Save role (waiting for approval)", "={{ $json.sql }}", [8, 0]);
  N.code(wf, "Build the approval message", code(["slack"], `
const s = ${S};
const role = $input.first().json;
return [{ json: { role, msg: { channel: s.slack_channel, text: 'New job description to approve: ' + role.title, blocks: jdBlocks(role, { portalUrl: s.portal_url }) } } }];`), [9, 0]);
  N.slack(wf, "Slack: post JD for approval", "chat.postMessage", "={{ JSON.stringify($json.msg) }}", [10, 0]);
  N.code(wf, "Check Slack + save message id", code(["sql"], `
${SLACK_OK("post the JD")}
const role = $('Build the approval message').first().json.role;
return [{ json: { sql: sqlSaveSlackTs(role.id, 'jd', $json.channel, $json.ts) } }];`), [11, 0]);
  N.pg(wf, "Save Slack message id", "={{ $json.sql }}", [12, 0]);
  N.code(wf, "Answer: sent for approval", `
const r = $('Build the approval message').first().json.role;
const v = $('Check the JD (quotes from the call)').first().json;
return [{ json: { code: 200, body: { ok: true, role_id: r.id, title: r.title, client: r.client_company, status: 'waiting for approval in Slack', warnings: v.warnings, searches_for: v.understood } } }];`, [13, 0]);
  N.code(wf, "AI failed", `return [{ json: { code: 502, body: { ok: false, error: 'The AI (Gemini) could not write the JD: ' + (($json.error && ($json.error.message || $json.error.description)) || 'no answer') + '. Try again in a minute.' }, alert: '🚨 Could not write a JD for ' + $('Check the call notes').first().json.meta.file_name + ': Gemini failed.' } }];`, [7, 1]);
  alertPair(wf, "Alert: JD failed", "$('AI failed').first().json.alert", [8, 1.6]);
  N.respond(wf, "Answer", [14, 0.5]);

  wf.chain("Call notes", "Load settings", "Check the call notes", "Notes OK?");
  wf.link("Notes OK?", "Already have this role?", 0);
  wf.link("Notes OK?", "Answer", 1);
  wf.link("Already have this role?", "New notes?");
  wf.link("New notes?", "Gemini: write the JD", 0);
  wf.link("New notes?", "Already have it", 1);
  wf.link("Already have it", "Answer");
  wf.link("Gemini: write the JD", "Check the JD (quotes from the call)", 0);
  wf.link("Gemini: write the JD", "AI failed", 1);
  wf.chain("Check the JD (quotes from the call)", "Save role (waiting for approval)", "Build the approval message", "Slack: post JD for approval", "Check Slack + save message id", "Save Slack message id", "Answer: sent for approval", "Answer");
  wf.link("AI failed", "Answer");
  wf.link("AI failed", "Alert: JD failed");
  return wf;
}

// =====================================================================
// 3. Slack buttons: approve JD -> shortlist; approve candidate -> GHL + outreach
// =====================================================================
function slackButtons() {
  const wf = new WF("RC-3 Slack Buttons");
  wf.sticky("## 3. Slack buttons (the recruiter's one click)\nSlack app → *Interactivity* → Request URL = this webhook.\n\n- Every click is checked: **Slack signature**, the recruiter list, and the button's own secret token. A button works **once** (double clicks do nothing).\n- **Approve JD** → JD emailed to the client (through the outbox) → top 5 candidates posted, each with score, 2-line reason and the CV file it came from. No good match → it says so.\n- **Approve outreach** → candidate added to the GoHighLevel pipeline + 3 emails queued (sent by workflow 5, stopped by a reply in workflow 6).", [0, -2.2], 980, 330, 5);
  N.webhook(wf, "Slack buttons", "aa-rc-slack", [0, 0], { respond: "onReceived", raw: true });
  N.code(wf, "Keep the raw request", code([], `
const it = $input.first();
let raw = '';
try { raw = utf8Decode(new Uint8Array(await this.helpers.getBinaryDataBuffer(0, 'data'))); } catch (e) { raw = ''; }
const h = it.json.headers || {};
return [{ json: { raw, ts: h['x-slack-request-timestamp'] || null, sig: h['x-slack-signature'] || null, body: it.json.body || {} } }];`), [1, 0]);
  N.settings(wf, [2, 0]);
  N.code(wf, "Check it's really Slack", code(["slack", "sql"], `
const k = $('Keep the raw request').first().json;
const s = ${S};
const v = verifySlack({ rawBody: k.raw, timestamp: k.ts, signature: k.sig, signingSecret: s.slack_signing_secret });
const a = parseAction(k.raw ? parseForm(k.raw) : k.body);
const say = (t) => [{ json: { route: 'tell', response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: t } } }];
if (!v.ok) return a.ok ? say('⛔ Not accepted: ' + v.why + '. Ask the admin to check the Slack signing secret setting.') : [{ json: { route: 'ignore', why: v.why } }];
if (!a.ok) return [{ json: { route: 'ignore', why: a.why } }];
if (a.action === 'open_portal') return [{ json: { route: 'ignore', why: 'link button' } }];
if (!isRecruiter(a.user_id, s.recruiter_slack_ids)) return say('⛔ Only recruiters can approve. Ask an admin to add your Slack id to recruiter_slack_ids.');
if (!/^[0-9a-f-]{36}$/i.test(a.id || '') || !a.token) return say('⛔ This button is not valid.');
const sql = a.action === 'jd_approve' ? sqlDecideRole(a.id, a.token, 'approve', a.user_id)
  : a.action === 'jd_reject' ? sqlDecideRole(a.id, a.token, 'reject', a.user_id)
  : sqlCandidateContext(a.id);
return [{ json: { route: a.action, a, sql } }];`), [3, 0]);
  N.route(wf, "Which button?", [
    ["Approve JD", "={{ $json.route === 'jd_approve' }}"], ["Reject JD", "={{ $json.route === 'jd_reject' }}"],
    ["Candidate", "={{ $json.route === 'cand_approve' || $json.route === 'cand_skip' }}"], ["Tell the clicker", "={{ $json.route === 'tell' }}"],
  ], [4, 0], "Ignore");
  N.noop(wf, "Ignore", [5, 2.4]);
  N.ephemeral(wf, "Slack: tell the clicker", [5, 1.8]);

  // ---- JD approve / reject
  N.pg(wf, "Approve the JD (once)", "={{ $json.sql }}", [5, -1.2]);
  N.code(wf, "JD: what happened?", code(["slack", "sql"], `
const r = $input.first().json;
const s = ${S};
const a = $("Check it's really Slack").first().json.a;
if (!r.changed) {
  const c = r.current || {};
  const why = !c.id ? 'This role no longer exists.' : !c.token_ok ? 'This button is not valid.' : c.status === 'open' ? 'Already approved by <@' + c.approved_by + '>.' : c.status === 'rejected' ? 'Already rejected by <@' + c.rejected_by + '>.' : 'Already handled.';
  return [{ json: { changed: false, response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: why } } }];
}
const role = r.role, jd = role.jd, to = jd.client_email, test = String(s.test_recipient || '').trim();
const mail = clientJdEmail(jd, s);
const decided = { text: '✅ *Approved by <@' + a.user_id + '>* — ' + (to ? 'JD emailed to ' + to + (test ? ' (test mode: it goes to ' + test + ')' : '') : 'no client email in the notes, so nothing was emailed') + '. Shortlist below.' };
return [{ json: { changed: true, role, update: { channel: a.channel, ts: a.ts, text: 'JD approved: ' + role.title, blocks: jdBlocks(role, { decided }) },
  sql_mail: to ? sqlQueueClientJd(role.id, to, mail.subject, mail.html) : 'select null as id' } }];`), [6, -1.2]);
  N.ifTrue(wf, "JD approved now?", "={{ $json.changed }}", [7, -1.2]);
  N.ephemeral(wf, "Slack: already handled (JD)", [8, -0.6]);
  N.slack(wf, "Slack: mark JD approved", "chat.update", "={{ JSON.stringify($json.update) }}", [8, -1.6], { soft: true });
  N.pg(wf, "Queue the JD email to the client", "={{ $('JD: what happened?').first().json.sql_mail }}", [9, -1.6]);
  N.pg(wf, "Load the CV bank", SQL.SQL_LOAD_CANDIDATES, [10, -1.6]);
  N.code(wf, "Pick the top 5", code(["search", "sql"], `
const role = $('JD: what happened?').first().json.role;
const row = $input.first().json;
const r = search(role.requirements || [], row.candidates || [], { mode: 'shortlist', budgetMax: role.jd && role.jd.budget_max });
return [{ json: { r, unreadable: row.unreadable, sql: sqlSaveShortlist(role.id, r.matches) } }];`), [11, -1.6]);
  N.pg(wf, "Save the shortlist", "={{ $json.sql }}", [12, -1.6]);
  N.code(wf, "Build the shortlist message", code(["slack"], `
const s = ${S};
const p = $('Pick the top 5').first().json;
const role = $input.first().json.role;
const items = $input.first().json.items || [];
let message = p.r.message;
if (p.unreadable) message += ' (' + p.unreadable + ' CV file(s) could not be read and are not searched: see the portal.)';
return [{ json: { role, msg: { channel: s.slack_channel, text: 'Shortlist for ' + role.title, blocks: shortlistBlocks(role, items, { message, understood: role.understood, portalUrl: s.portal_url }) } } }];`), [13, -1.6]);
  N.slack(wf, "Slack: post the shortlist", "chat.postMessage", "={{ JSON.stringify($json.msg) }}", [14, -1.6]);
  N.code(wf, "Check Slack + save shortlist id", code(["sql"], `
${SLACK_OK("post the shortlist")}
return [{ json: { sql: sqlSaveSlackTs($('Build the shortlist message').first().json.role.id, 'shortlist', $json.channel, $json.ts) } }];`), [15, -1.6]);
  N.pg(wf, "Save shortlist message id", "={{ $json.sql }}", [16, -1.6]);

  N.pg(wf, "Reject the JD (once)", "={{ $json.sql }}", [5, -0.2]);
  N.code(wf, "Reject: what happened?", code(["slack"], `
const r = $input.first().json;
const a = $("Check it's really Slack").first().json.a;
if (!r.changed) return [{ json: { changed: false, response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: 'Already handled by someone else.' } } }];
return [{ json: { changed: true, update: { channel: a.channel, ts: a.ts, text: 'JD rejected', blocks: jdBlocks(r.role, { decided: { text: '❌ *Rejected by <@' + a.user_id + '>*. Nothing was sent to the client. Fix the notes and add the role again in the portal.' } }) } } }];`), [6, -0.2]);
  N.ifTrue(wf, "Rejected now?", "={{ $json.changed }}", [7, -0.2]);
  N.slack(wf, "Slack: mark JD rejected", "chat.update", "={{ JSON.stringify($json.update) }}", [8, 0.2], { soft: true });

  // ---- candidate approve / skip
  N.pg(wf, "Load candidate + role", "={{ $json.sql }}", [5, 0.9], { alwaysOutputData: true });
  N.code(wf, "Can we start outreach?", code(["outreach", "ghl", "sql"], `
const c = $input.first().json || {};
const a = $("Check it's really Slack").first().json.a;
const s = ${S};
const say = (t) => [{ json: { ok: false, response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: t } } }];
if (!c.item_id) return say('This shortlist entry no longer exists.');
if (c.approval_token !== a.token) return say('⛔ This button is not valid.');
if (c.status !== 'proposed') return say(c.status === 'approved' ? 'Already approved by <@' + c.decided_by + '>.' : 'Already skipped by <@' + c.decided_by + '>.');
if (c.role_status !== 'open') return say('The role is ' + c.role_status + ', so outreach is not allowed.');
if (a.action === 'cand_skip') return [{ json: { ok: true, approve: false, c, sql: sqlDecideCandidate(c.item_id, a.token, 'skip', a.user_id, []) } }];
if (!c.email) return say("⚠️ " + c.name + "'s CV has no email address, so no email sequence can start. Contact them another way, or upload a CV with an email.");
const mails = planOutreach({ role: { id: c.role_id, title: c.title, jd: c.jd }, cand: { candidate_id: c.candidate_id, name: c.name, email: c.email, reason1: c.reason1 }, settings: s });
return [{ json: { ok: true, approve: true, c, sql: sqlDecideCandidate(c.item_id, a.token, 'approve', a.user_id, mails),
  contact: candidateContactBody({ name: c.name, email: c.email, phone: c.phone }, { slug: c.slug, title: c.title }, s.ghl_location_id) } }];`), [6, 0.9]);
  N.ifTrue(wf, "Allowed?", "={{ $json.ok }}", [7, 0.9]);
  N.ephemeral(wf, "Slack: tell why not", [8, 1.5]);
  N.pg(wf, "Approve or skip (once)", "={{ $json.sql }}", [8, 0.9]);
  N.code(wf, "Candidate: what happened?", `
const d = $('Can we start outreach?').first().json;
const r = $input.first().json;
const a = $("Check it's really Slack").first().json.a;
if (!r.changed) return [{ json: { route: 'already', response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: 'Already handled by someone else.' } } }];
return [{ json: { route: d.approve ? 'ghl' : 'refresh', pipeline_id: r.pipeline_id || null } }];`, [9, 0.9]);
  N.route(wf, "Approved or skipped?", [["Approved: add to GHL", "={{ $json.route === 'ghl' }}"], ["Skipped", "={{ $json.route === 'refresh' }}"]], [10, 0.9], "Already handled");
  N.ephemeral(wf, "Slack: already handled", [11, 1.9]);
  N.ghl(wf, "GHL: create/update contact", "POST", `=${GHL}/contacts/upsert`, "={{ JSON.stringify($('Can we start outreach?').first().json.contact) }}", [11, 0.4]);
  N.ghl(wf, "GHL: read pipelines", "GET", `=${GHL}/opportunities/pipelines`, null, [12, 0.4], { query: [{ name: "locationId", value: `={{ ${S}.ghl_location_id }}` }] });
  N.code(wf, "Pick stage: Outreach Approved", code(["ghl"], `
const s = ${S};
const d = $('Can we start outreach?').first().json;
const contact = $('GHL: create/update contact').first().json;
const contactId = (contact.contact && contact.contact.id) || contact.id || null;
try {
  if (!contactId) throw new Error('contact not created: ' + JSON.stringify(contact).slice(0, 200));
  const ids = pickStage($input.first().json, s.ghl_pipeline_name, 'Outreach Approved');
  return [{ json: { ok: true, contactId, opp: candidateOpportunityBody(ids, { name: d.c.name }, { title: d.c.title, client_company: d.c.client_company }, contactId, s.ghl_location_id) } }];
} catch (e) { return [{ json: { ok: false, contactId, error: e.message } }]; }`), [13, 0.4]);
  N.ghl(wf, "GHL: add to candidate pipeline", "POST", `=${GHL}/opportunities/upsert`, "={{ JSON.stringify($json.opp || {}) }}", [14, 0.4]);
  N.code(wf, "Save GHL ids", code(["sql"], `
const p = $('Pick stage: Outreach Approved').first().json;
const d = $('Can we start outreach?').first().json;
const pid = $('Candidate: what happened?').first().json.pipeline_id;
const o = $input.first().json;
const oppId = (o.opportunity && o.opportunity.id) || o.id || null;
if (p.ok && oppId) return [{ json: { sql: sqlSaveGhlIds(pid, d.c.candidate_id, p.contactId, oppId) } }];
const why = p.error || (o.error && (o.error.message || JSON.stringify(o.error))) || 'no opportunity id returned';
return [{ json: { sql: sqlRecordAlert('ghl:' + pid, 'error', 'Candidate not added to GoHighLevel', d.c.name + ' (' + d.c.title + '): ' + why + '. Outreach emails still go out; add them to the pipeline by hand.') } }];`), [15, 0.4]);
  N.pg(wf, "Save GHL ids (or alert)", "={{ $json.sql }}", [16, 0.4]);
  N.code(wf, "Reload the shortlist", code(["sql"], `return [{ json: { sql: sqlLoadShortlist($('Can we start outreach?').first().json.c.role_id) } }];`), [17, 0.9]);
  N.pg(wf, "Load the shortlist", "={{ $json.sql }}", [18, 0.9]);
  N.code(wf, "Rebuild the shortlist message", code(["slack"], `
const s = ${S};
const a = $("Check it's really Slack").first().json.a;
const role = $input.first().json.role;
return [{ json: { update: { channel: a.channel, ts: a.ts, text: 'Shortlist for ' + role.title, blocks: shortlistBlocks(role, $input.first().json.items || [], { understood: role.understood, portalUrl: s.portal_url }) } } }];`), [19, 0.9]);
  N.slack(wf, "Slack: update the shortlist", "chat.update", "={{ JSON.stringify($json.update) }}", [20, 0.9], { soft: true });

  wf.chain("Slack buttons", "Keep the raw request", "Load settings", "Check it's really Slack", "Which button?");
  wf.link("Which button?", "Approve the JD (once)", 0);
  wf.link("Which button?", "Reject the JD (once)", 1);
  wf.link("Which button?", "Load candidate + role", 2);
  wf.link("Which button?", "Slack: tell the clicker", 3);
  wf.link("Which button?", "Ignore", 4);
  wf.chain("Approve the JD (once)", "JD: what happened?", "JD approved now?");
  wf.link("JD approved now?", "Slack: mark JD approved", 0);
  wf.link("JD approved now?", "Slack: already handled (JD)", 1);
  wf.chain("Slack: mark JD approved", "Queue the JD email to the client", "Load the CV bank", "Pick the top 5", "Save the shortlist", "Build the shortlist message", "Slack: post the shortlist", "Check Slack + save shortlist id", "Save shortlist message id");
  wf.chain("Reject the JD (once)", "Reject: what happened?", "Rejected now?");
  wf.link("Rejected now?", "Slack: mark JD rejected", 0);
  wf.link("Rejected now?", "Slack: already handled (JD)", 1);
  wf.chain("Load candidate + role", "Can we start outreach?", "Allowed?");
  wf.link("Allowed?", "Approve or skip (once)", 0);
  wf.link("Allowed?", "Slack: tell why not", 1);
  wf.chain("Approve or skip (once)", "Candidate: what happened?", "Approved or skipped?");
  wf.link("Approved or skipped?", "GHL: create/update contact", 0);
  wf.link("Approved or skipped?", "Reload the shortlist", 1);
  wf.link("Approved or skipped?", "Slack: already handled", 2);
  wf.chain("GHL: create/update contact", "GHL: read pipelines", "Pick stage: Outreach Approved", "GHL: add to candidate pipeline", "Save GHL ids", "Save GHL ids (or alert)", "Reload the shortlist");
  wf.chain("Reload the shortlist", "Load the shortlist", "Rebuild the shortlist message", "Slack: update the shortlist");
  return wf;
}

// =====================================================================
// 4. Ask in plain English (Slack /aa-ask, and the portal's test page)
// =====================================================================
function ask() {
  const wf = new WF("RC-4 Ask the CV Bank");
  wf.sticky("## 4. Ask in plain English\n- Slack: `/aa-ask who has 3+ years of GHL and speaks Arabic?` (Slack app → Slash Commands → Request URL = the first webhook)\n- Portal test page: POST `{ question }` with the `X-AA-Secret` header to the second webhook.\n\nGemini only turns the question into requirements; **code** decides what words mean (\"Salesforce CPQ\" is never widened to \"Salesforce\"), matches, scores and writes the 2-line reasons from CV facts. If Gemini is down, a backup parser takes over. No match → it says so.", [0, -2.1], 900, 320, 5);
  N.webhook(wf, "Slack /aa-ask", "aa-rc-ask", [0, 0], { raw: true });
  N.webhook(wf, "Portal ask API", "aa-rc-ask-api", [0, 1], { auth: true });
  N.code(wf, "Keep the raw request", code([], `
let raw = '';
try { raw = utf8Decode(new Uint8Array(await this.helpers.getBinaryDataBuffer(0, 'data'))); } catch (e) { raw = ''; }
const h = $input.first().json.headers || {};
return [{ json: { raw, ts: h['x-slack-request-timestamp'] || null, sig: h['x-slack-signature'] || null, body: $input.first().json.body || {} } }];`), [1, 0]);
  N.settings(wf, [2, 0.5]);
  N.code(wf, "Read the question", code(["slack", "search"], `
${PICK}
const s = ${S};
const api = pick('Portal ask API');
if (api) {
  const q = String((api.body || {}).question || '').trim().slice(0, 500);
  if (!q) return [{ json: { ok: false, from: 'api', code: 400, body: { ok: false, error: 'question is required' } } }];
  return [{ json: { ok: true, from: 'api', question: q, user: 'portal', ask_body: geminiAskRequest(q), source: (api.body || {}).source || 'portal' } }];
}
const k = pick('Keep the raw request');
const v = verifySlack({ rawBody: k.raw, timestamp: k.ts, signature: k.sig, signingSecret: s.slack_signing_secret });
const sl = parseSlash(k.raw ? parseForm(k.raw) : k.body);
if (!v.ok) return [{ json: { ok: false, from: 'slack', code: 200, body: { response_type: 'ephemeral', text: '⛔ Not accepted: ' + v.why } } }];
if (!sl.text) return [{ json: { ok: false, from: 'slack', code: 200, body: { response_type: 'ephemeral', text: 'Ask me about candidates, e.g. \`/aa-ask who has 3+ years of GHL and speaks Arabic?\`' } } }];
return [{ json: { ok: true, from: 'slack', question: sl.text.slice(0, 500), user: sl.user_id, response_url: sl.response_url, ask_body: geminiAskRequest(sl.text),
  code: 200, body: { response_type: 'ephemeral', text: '🔎 Searching the CV bank for: ' + sl.text } } }];`), [3, 0.5]);
  N.ifTrue(wf, "From Slack?", "={{ $json.from === 'slack' }}", [4, 0.5]);
  N.respond(wf, "Answer Slack now (within 3 s)", [5, 0]);
  N.ifTrue(wf, "Slack question OK?", "={{ $('Read the question').first().json.ok }}", [6, 0]);
  N.ifTrue(wf, "Portal question OK?", "={{ $json.ok }}", [5, 1]);
  N.respond(wf, "Answer the portal (bad request)", [6, 1.6]);
  N.http(wf, "Gemini: understand the question", {
    url: `={{ ${S}.gemini_api_base }}/models/{{ ${S}.gemini_model }}:generateContent`, body: "={{ JSON.stringify($('Read the question').first().json.ask_body) }}",
    cred: CRED.gemini, soft: true, retry: 2, timeout: 60000,
  }, [7, 0.5]);
  N.pg(wf, "Load the CV bank", SQL.SQL_LOAD_CANDIDATES, [8, 0.5]);
  N.code(wf, "Search + score", code(["search", "slack", "profile", "sql"], `
const q = $('Read the question').first().json;
const s = ${S};
const { reqs, how } = understandQuestion($('Gemini: understand the question').first().json, q.question);
const row = $input.first().json;
const r = search(reqs, row.candidates || [], { mode: 'ask' });
const slack = { response_type: 'in_channel', replace_original: false, text: r.message, blocks: askBlocks(q.question, r, { unreadable: row.unreadable, askedBy: q.user, portalUrl: s.portal_url }) };
const api = { ok: true, question: q.question, understood: r.understood, how, no_match: r.no_match, message: r.message,
  matches: r.matches.map((m) => ({ name: m.name, score: m.score, reason1: m.reason1, reason2: m.reason2, cv: m.cv })),
  close: r.close.map((m) => ({ name: m.name, score: m.score, reason2: m.reason2 })), unreadable: row.unreadable };
return [{ json: { from: q.from, response_url: q.response_url, slack, code: 200, body: api,
  sql: sqlLogAsk(q.from === 'slack' ? 'slack' : q.source, q.user, q.question, r.understood, api) } }];`), [9, 0.5]);
  N.pg(wf, "Log the question", "={{ $json.sql }}", [10, 1.2], { onError: "continueRegularOutput" });
  N.ifTrue(wf, "Asked in Slack?", "={{ $('Search + score').first().json.from === 'slack' }}", [11, 0.5]);
  N.http(wf, "Slack: post the answer", { url: "={{ $('Search + score').first().json.response_url }}", body: "={{ JSON.stringify($('Search + score').first().json.slack) }}", retry: 2 }, [12, 0]);
  N.code(wf, "Portal answer", `return [{ json: { code: 200, body: $('Search + score').first().json.body } }];`, [12, 1]);
  N.respond(wf, "Answer the portal", [13, 1]);

  wf.chain("Slack /aa-ask", "Keep the raw request", "Load settings");
  wf.link("Portal ask API", "Load settings");
  wf.chain("Load settings", "Read the question", "From Slack?");
  wf.link("From Slack?", "Answer Slack now (within 3 s)", 0);
  wf.link("From Slack?", "Portal question OK?", 1);
  wf.link("Answer Slack now (within 3 s)", "Slack question OK?");
  wf.link("Slack question OK?", "Gemini: understand the question", 0);
  wf.link("Portal question OK?", "Gemini: understand the question", 0);
  wf.link("Portal question OK?", "Answer the portal (bad request)", 1);
  wf.chain("Gemini: understand the question", "Load the CV bank", "Search + score", "Log the question", "Asked in Slack?");
  wf.link("Asked in Slack?", "Slack: post the answer", 0);
  wf.link("Asked in Slack?", "Portal answer", 1);
  wf.link("Portal answer", "Answer the portal");
  return wf;
}


// =====================================================================
// 5. Email sender (the only workflow that emails anyone)
// =====================================================================
function sender() {
  const wf = new WF("RC-5 Email Sender");
  wf.sticky("## 5. Email sender (every 2 minutes)\nThe **only** place that emails candidates or clients. Other workflows just add rows to the outbox (`messages`).\n\nBefore sending, each email is checked again: candidate replied, moved stage, or role closed → cancelled instead. Each email is claimed once (row lock), so it can never go out twice. **While testing, every email goes to `test_recipient`**, with the real address in the subject.\n\nEmail 1 sent → GoHighLevel stage *Contacted*. Failures retry after 2 and 4 minutes, then alert.", [0, -1.7], 820, 300, 5);
  wf.add("Every 2 minutes", "n8n-nodes-base.scheduleTrigger", 1.2, { rule: { interval: [{ field: "minutes", minutesInterval: 2 }] } }, [0, 0]);
  N.settings(wf, [1, 0]);
  N.pg(wf, "Claim due emails", SQL.sqlClaimDue(20), [2, 0]);
  N.ifTrue(wf, "Anything to send?", "={{ !!$json.id }}", [3, 0]);
  N.gmailSend(wf, "Send email (Gmail)", "={{ $json.sent_to }}", "={{ $json.sent_subject }}", "={{ $json.body_html }}", [4, 0], { onError: "continueErrorOutput" });
  N.codeEach(wf, "Build mark-sent SQL", code(["sql"], `
return { json: { sql: sqlMarkSent($('Claim due emails').item.json.id, $json.id || null, $json.threadId || null) } };`), [5, -0.4]);
  N.pg(wf, "Mark sent", "={{ $json.sql }}", [6, -0.4]);
  N.ifTrue(wf, "Move to Contacted in GHL?", "={{ $json.moved_to_contacted && !!$json.ghl_opportunity_id }}", [7, -0.4]);
  N.ghl(wf, "GHL: read pipelines", "GET", `=${GHL}/opportunities/pipelines`, null, [8, -0.8], { query: [{ name: "locationId", value: `={{ ${S}.ghl_location_id }}` }] });
  N.code(wf, "Stage: Contacted", code(["ghl"], `
const s = ${S};
const pipes = $input.first().json;
return $('Move to Contacted in GHL?').all().map((it) => {
  try { const ids = pickStage(pipes, s.ghl_pipeline_name, 'Contacted'); return { json: { opp: it.json.ghl_opportunity_id, body: { pipelineId: ids.pipelineId, pipelineStageId: ids.stageId } } }; }
  catch (e) { return { json: { opp: it.json.ghl_opportunity_id, body: {}, error: e.message } }; }
});`), [9, -0.8]);
  N.ghl(wf, "GHL: move to Contacted", "PUT", `=${GHL}/opportunities/{{ $json.opp }}`, "={{ JSON.stringify($json.body) }}", [10, -0.8]);
  N.codeEach(wf, "Build mark-failed SQL", code(["sql"], `
const e = $json.error;
const msg = (e && (e.message || e.description)) || (typeof e === 'string' ? e : JSON.stringify($json).slice(0, 300));
return { json: { sql: sqlMarkFailed($('Claim due emails').item.json.id, msg) } };`), [5, 0.6]);
  N.pg(wf, "Mark failed (retry or give up)", "={{ $json.sql }}", [6, 0.6]);
  N.ifTrue(wf, "Gave up?", "={{ $json.alert }}", [7, 0.6]);
  alertPair(wf, "Alert: email failed", "'🚨 ' + $json.title + ': ' + $json.details", [8, 0.6]);
  wf.chain("Every 2 minutes", "Load settings", "Claim due emails", "Anything to send?");
  wf.link("Anything to send?", "Send email (Gmail)", 0);
  wf.link("Send email (Gmail)", "Build mark-sent SQL", 0);
  wf.link("Send email (Gmail)", "Build mark-failed SQL", 1);
  wf.chain("Build mark-sent SQL", "Mark sent", "Move to Contacted in GHL?");
  wf.link("Move to Contacted in GHL?", "GHL: read pipelines", 0);
  wf.chain("GHL: read pipelines", "Stage: Contacted", "GHL: move to Contacted");
  wf.chain("Build mark-failed SQL", "Mark failed (retry or give up)", "Gave up?");
  wf.link("Gave up?", "Alert: email failed", 0);
  return wf;
}

// =====================================================================
// 6. A reply stops the sequence
// =====================================================================
function replies() {
  const wf = new WF("RC-6 Reply Stops Outreach");
  wf.sticky("## 6. A reply stops the outreach\nChecks the Gmail inbox every minute. A reply is matched to our email by **Gmail thread**. Out-of-office and bounces don't count.\n\nOn a real reply: pending emails for that candidate are cancelled, the stage becomes **Replied** (database + GoHighLevel) and the recruiter is told in Slack. A client's reply to the JD email is passed to Slack too.", [0, -1.6], 760, 280, 5);
  wf.add("Gmail: new replies", "n8n-nodes-base.gmailTrigger", 1.2, {
    pollTimes: { item: [{ mode: "everyMinute" }] }, simple: false, filters: { q: "in:inbox -from:me", includeSpamTrash: false }, options: {},
  }, [0, 0], { credentials: CRED.gmail });
  N.code(wf, "Read the reply", code(["human", "sql"], `
return $input.all().map((i) => normalizeReply(i.json)).filter((ev) => !ev.skip)
  .map((ev) => ({ json: { ...ev, sql_event: sqlRecordEvent(ev.event_key, 'reply', ev), sql_reply: sqlReply(ev) } }));`), [1, 0]);
  N.pg(wf, "Seen before? (dedupe)", "={{ $json.sql_event }}", [2, 0]);
  N.code(wf, "Keep new replies", `
return $input.all().map((it, i) => ({ json: { ...$('Read the reply').all()[i].json, is_new: it.json.is_new } })).filter((x) => x.json.is_new);`, [3, 0]);
  N.pg(wf, "Stop the sequence", "={{ $json.sql_reply }}", [4, 0]);
  N.settings(wf, [5, 0], { executeOnce: false });
  N.code(wf, "What to tell the recruiter", code([], `
const out = [];
const replies = $('Keep new replies').all();
$('Stop the sequence').all().forEach((it, i) => {
  const r = it.json, ev = replies[i] ? replies[i].json : {};
  if (r.stopped) out.push({ json: { ghl: r.ghl_opportunity_id || null, text: '💬 *' + r.name + '* replied about *' + r.role_title + '*. Outreach stopped (' + r.cancelled + ' planned email(s) cancelled). Over to you!' + (ev.snippet ? '\\n> ' + ev.snippet : '') } });
  else if (r.kind === 'client_jd') out.push({ json: { ghl: null, text: '📨 The client replied to the JD for *' + r.role_title + '*: ' + (ev.snippet || ev.subject || '') } });
});
return out;`), [6, 0]);
  N.ifTrue(wf, "Move in GHL?", "={{ !!$json.ghl }}", [7, 0]);
  N.ghl(wf, "GHL: read pipelines", "GET", `=${GHL}/opportunities/pipelines`, null, [8, -0.4], { query: [{ name: "locationId", value: `={{ ${S}.ghl_location_id }}` }] });
  N.code(wf, "Stage: Replied", code(["ghl"], `
const s = ${S};
const pipes = $input.first().json;
return $('Move in GHL?').all().map((it) => {
  try { const ids = pickStage(pipes, s.ghl_pipeline_name, 'Replied'); return { json: { opp: it.json.ghl, body: { pipelineId: ids.pipelineId, pipelineStageId: ids.stageId } } }; }
  catch (e) { return { json: { opp: it.json.ghl, body: {}, error: e.message } }; }
});`), [9, -0.4]);
  N.ghl(wf, "GHL: move to Replied", "PUT", `=${GHL}/opportunities/{{ $json.opp }}`, "={{ JSON.stringify($json.body) }}", [10, -0.4]);
  N.slack(wf, "Slack: tell the recruiter", "chat.postMessage", `={{ JSON.stringify({ channel: ${S}.slack_channel, text: $('What to tell the recruiter').item.json.text }) }}`, [8, 0.6], { soft: true });
  wf.chain("Gmail: new replies", "Read the reply", "Seen before? (dedupe)", "Keep new replies", "Stop the sequence", "Load settings", "What to tell the recruiter");
  wf.link("What to tell the recruiter", "Move in GHL?");
  wf.link("What to tell the recruiter", "Slack: tell the recruiter");
  wf.link("Move in GHL?", "GHL: read pipelines", 0);
  wf.chain("GHL: read pipelines", "Stage: Replied", "GHL: move to Replied");
  return wf;
}

// =====================================================================
// 7. Error alerts
// =====================================================================
function errors() {
  const wf = new WF("RC-7 Error Alerts");
  wf.sticky("## 7. Error alerts: no silent failures\nSet this as the **Error workflow** of workflows 1-6 and 8 (Workflow settings → Error workflow).\n\nAny crash ends up here: Slack first, email if Slack fails. It still works if the database is down (edit the two fallback lines once).", [0, -1.3], 640, 240, 3);
  wf.add("When any workflow fails", "n8n-nodes-base.errorTrigger", 1, {}, [0, 0]);
  N.settings(wf, [1, 0], { onError: "continueRegularOutput", alwaysOutputData: true });
  N.code(wf, "Write the alert", code(["sql"], `
// Fallbacks if the database itself is down. EDIT THESE LINES ONCE.
const FALLBACK = { slack_channel: '#aa-recruiting', alert_email: 'you@example.com', slack_api_base: 'https://slack.com/api' };
const t = $('When any workflow fails').first().json;
const s = $('Load settings').first().json || {};
const ex = t.execution || {}; const err = ex.error || (t.trigger && t.trigger.error) || {};
const text = '🚨 *' + ((t.workflow && t.workflow.name) || 'A workflow') + '* failed' + (ex.lastNodeExecuted ? ' at step "' + ex.lastNodeExecuted + '"' : '') +
  '\\n' + (err.message || 'Unknown error') + (err.description ? '\\n' + err.description : '') + (ex.url ? '\\nOpen the run: ' + ex.url : '') + '\\nTime: ' + new Date().toISOString();
return [{ json: { text, msg: { channel: s.slack_channel || FALLBACK.slack_channel, text }, api: s.slack_api_base || FALLBACK.slack_api_base, alert_email: s.alert_email || FALLBACK.alert_email,
  sql: sqlRecordAlert('wf-error:' + (ex.id || Date.now()), 'error', 'Workflow failed: ' + ((t.workflow && t.workflow.name) || ''), text) } }];`), [2, 0]);
  N.pg(wf, "Log alert", "={{ $json.sql }}", [3, 0.8], { onError: "continueRegularOutput" });
  N.http(wf, "Alert in Slack", { url: "={{ $('Write the alert').first().json.api }}/chat.postMessage", body: "={{ JSON.stringify($('Write the alert').first().json.msg) }}", cred: CRED.slack, errOut: true, retry: 2,
    headers: [{ name: "Content-Type", value: "application/json; charset=utf-8" }] }, [3, 0]);
  N.code(wf, "Did Slack accept it?", `if ($json.ok === false) throw new Error('Slack: ' + $json.error); return $input.all();`, [4, 0], { onError: "continueErrorOutput" });
  wf.add("Alert by email (Slack failed)", "n8n-nodes-base.gmail", 2.1, {
    sendTo: "={{ $('Write the alert').first().json.alert_email }}", subject: "[AA-RC] A workflow failed", emailType: "text",
    message: "={{ $('Write the alert').first().json.text }}\n\n(Slack could not be reached, so this came by email.)", options: { appendAttribution: false },
  }, [5, 0.5], { credentials: CRED.gmail, webhookId: uuid("rc-err-gmail") });
  wf.chain("When any workflow fails", "Load settings", "Write the alert");
  wf.link("Write the alert", "Alert in Slack");
  wf.link("Write the alert", "Log alert");
  wf.link("Alert in Slack", "Did Slack accept it?", 0);
  wf.link("Alert in Slack", "Alert by email (Slack failed)", 1);
  wf.link("Did Slack accept it?", "Alert by email (Slack failed)", 1);
  return wf;
}

// =====================================================================
// 8. Watchdog + GoHighLevel stage sync
// =====================================================================
function watchdog() {
  const wf = new WF("RC-8 Watchdog");
  wf.sticky("## 8. Watchdog (every 15 minutes)\nCatches what never crashes:\n- a CV stuck while reading, emails failed/stuck/overdue, the sender not running, a JD waiting in Slack for 24 h\n- candidates who never replied after all 3 emails → **Closed - No Response** (database + GoHighLevel)\n\nThen copies **manual stage moves made in GoHighLevel** (Interviewing, Submitted, Placed...) back to the database, so the portal shows them. Each problem is reported once.", [0, -1.7], 820, 300, 5);
  wf.add("Every 15 minutes", "n8n-nodes-base.scheduleTrigger", 1.2, { rule: { interval: [{ field: "minutes", minutesInterval: 15 }] } }, [0, 0]);
  N.settings(wf, [1, 0]);
  N.pg(wf, "Find new problems", SQL.sqlWatchdog(), [2, 0], { alwaysOutputData: true });
  N.code(wf, "Sort them", `
const rows = $input.all().map((i) => i.json);
const alerts = rows.filter((r) => r.alert_key);
const closes = rows.filter((r) => r.ghl_opportunity_id).map((r) => r.ghl_opportunity_id);
const icon = (l) => (l === 'error' ? '🚨' : l === 'info' ? 'ℹ️' : '⚠️');
return [{ json: { any: alerts.length > 0, closes, text: '*Watchdog: ' + alerts.length + ' new item(s)*\\n' + alerts.map((r) => icon(r.level) + ' *' + r.title + '*: ' + r.details).join('\\n') } }];`, [3, 0], { alwaysOutputData: true });
  N.ifTrue(wf, "Anything to report?", "={{ $json.any }}", [4, -0.5]);
  alertPair(wf, "Alert: watchdog", "$('Sort them').first().json.text", [5, -0.5]);
  N.ghl(wf, "GHL: read pipelines", "GET", `=${GHL}/opportunities/pipelines`, null, [4, 0.8], { query: [{ name: "locationId", value: `={{ ${S}.ghl_location_id }}` }] });
  N.code(wf, "Plan GHL moves", code(["ghl"], `
const s = ${S};
const pipes = $input.first().json;
const closes = $('Sort them').first().json.closes || [];
let ids = null, names = {};
try { ids = pickStage(pipes, s.ghl_pipeline_name, 'Closed - No Response'); names = stageNames(pipes, s.ghl_pipeline_name); } catch (e) { return [{ json: { kind: 'skip', error: e.message } }]; }
return [...closes.map((opp) => ({ json: { kind: 'close', opp, body: { pipelineId: ids.pipelineId, pipelineStageId: ids.stageId } } })),
  { json: { kind: 'sync', pipelineId: names.pipelineId, names: names.names } }];`), [5, 0.8]);
  N.route(wf, "Close or sync?", [["Close", "={{ $json.kind === 'close' }}"], ["Sync", "={{ $json.kind === 'sync' }}"]], [6, 0.8], "Skip");
  N.ghl(wf, "GHL: move to Closed - No Response", "PUT", `=${GHL}/opportunities/{{ $json.opp }}`, "={{ JSON.stringify($json.body) }}", [7, 0.4]);
  N.ghl(wf, "GHL: list our opportunities", "GET", `=${GHL}/opportunities/search`, null, [7, 1.2], {
    query: [{ name: "location_id", value: `={{ ${S}.ghl_location_id }}` }, { name: "pipeline_id", value: "={{ $json.pipelineId }}" }, { name: "limit", value: "100" }],
  });
  N.code(wf, "Stages changed in GHL", code(["sql"], `
const names = $('Close or sync?').first().json.names || {};
const opps = ($input.first().json.opportunities || []);
const rows = opps.map((o) => ({ opportunity_id: o.id, stage: names[o.pipelineStageId] })).filter((r) => r.opportunity_id && r.stage);
return [{ json: { sql: sqlSyncStages(rows) } }];`), [8, 1.2]);
  N.pg(wf, "Copy stages to the database", "={{ $json.sql }}", [9, 1.2]);
  wf.chain("Every 15 minutes", "Load settings", "Find new problems", "Sort them", "Anything to report?");
  wf.link("Anything to report?", "Alert: watchdog", 0);
  wf.link("Sort them", "GHL: read pipelines");
  wf.chain("GHL: read pipelines", "Plan GHL moves", "Close or sync?");
  wf.link("Close or sync?", "GHL: move to Closed - No Response", 0);
  wf.link("Close or sync?", "GHL: list our opportunities", 1);
  wf.chain("GHL: list our opportunities", "Stages changed in GHL", "Copy stages to the database");
  return wf;
}

// =====================================================================
// 0. Load the 60 test CVs from GitHub into workflow 1
// =====================================================================
function loader() {
  const wf = new WF("RC-0 Load Test CVs");
  const files = fs.readdirSync(path.join(ROOT, "data", "cvs")).sort();
  const CASES = [
    ["All 60 CVs", null],
    ["One normal CV (Mona Adel)", ["cvs/Adel, Mona - CV.pdf"]],
    ["Scanned CV (Joy Bautista)", ["cvs/Joy Bautista - scanned CV.pdf"]],
    ["Same file twice (Omar Haddad)", ["cvs/Omar_Haddad_CV.pdf", "cvs/CV - Omar Haddad (1).pdf"]],
    ["Same CV as PDF and Word (Valentina Rojas)", ["cvs/Valentina_Rojas_CV.pdf", "cvs/Valentina Rojas - Resume.docx"]],
    ["Same phone, different email (Mariana Silva)", ["cvs/Mariana_Silva_CV.pdf", "cvs/Mariana S - Paid Media.docx"]],
    ["Updated CV arrives after the old one (Ali Raza)", ["cvs/Ali Raza CV.pdf", "cvs/Ali-Raza-Resume.docx"]],
    ["Updated CV arrives before the old one (Hira Qureshi)", ["cvs/Hira Qureshi - Automation Engineer.pdf", "cvs/Hira_Qureshi_CV.docx"]],
    ["CV with no email (Kofi Mensah)", ["cvs/Kofi_Mensah_CV.docx"]],
    ["Unreadable files (blurry photo + old .doc)", ["extra-tests/blurry-phone-photo-CV.pdf", "extra-tests/old-word-format-CV.doc"]],
  ];
  for (const [, list] of CASES) for (const f of list || []) if (!fs.existsSync(path.join(ROOT, "data", f))) throw new Error("RC-0 test case file missing: " + f);
  wf.sticky("## 0. Load test CVs (open the form, pick what to send)\n**Environment**: *Test* sends to n8n's test address (open workflow 1 and click *Listen for test event* first; n8n takes one file per click, so only the first file of the case is sent). *Production* sends every file of the case to the live address (workflow 1 must be active), one every 8 seconds.\n\n**Test case**: all 60 CVs, or one of the messy cases (scan, duplicates, updated CVs, no email, unreadable files).\n\nEdit the two lines at the top of *List the CV files* once: your repo's raw address and your n8n address.", [0, -1.7], 760, 300, 4);
  wf.add("Choose what to load (On form submission)", "n8n-nodes-base.formTrigger", 2.2, {
    formTitle: "AA-RC Load Test CVs",
    formDescription: "Sends made-up test CVs to workflow 1 (CV Intake).",
    formFields: { values: [
      { fieldLabel: "Environment", fieldType: "dropdown", fieldOptions: { values: [{ option: "Test" }, { option: "Production" }] }, requiredField: true },
      { fieldLabel: "Test case", fieldType: "dropdown", fieldOptions: { values: CASES.map(([c]) => ({ option: c })) }, requiredField: true },
    ] },
    responseMode: "onReceived",
    options: {},
  }, [0, 0], { webhookId: uuid("aa-rc-0-form") });
  const casesJs = "{\n" + CASES.map(([c, list]) => `  ${JSON.stringify(c)}: ${list ? JSON.stringify(list) : "ALL_60.map((f) => 'cvs/' + f)"},`).join("\n") + "\n}";
  N.code(wf, "List the CV files", `// Reads the two dropdowns of "Choose what to load (On form submission)".

// EDIT THESE TWO LINES ONCE:
const REPO = 'https://raw.githubusercontent.com/nejour/ai-recruiting-copilot/main/data/';
const N8N = 'https://n8ndemo.remotelyx.com';

const ALL_60 = ${JSON.stringify(files)};

// The dropdown text must match these keys exactly. Files are sent in this order.
const CASES = ${casesJs};

const form = $input.first().json;
const env = String(form['Environment'] || '').trim();
const pick = String(form['Test case'] || '').trim();

if (env !== 'Test' && env !== 'Production') throw new Error('Environment must be Test or Production, got: ' + env);
if (!CASES[pick]) throw new Error('Unknown test case: ' + pick + '. Allowed: ' + Object.keys(CASES).join(' | '));

// Test = n8n's test URL: AA-RC-1 must be open with "Listen for test event" clicked.
// n8n's test URL takes ONE call per click, so Test mode sends only the first file.
// Production = the live URL: AA-RC-1 must be Active. Every file of the case is sent.
const webhook = N8N + (env === 'Test' ? '/webhook-test/aa-rc-cv' : '/webhook/aa-rc-cv');
const files = env === 'Test' ? CASES[pick].slice(0, 1) : CASES[pick];

return files.map((p) => {
  const file_name = p.split('/').pop();
  const folder = p.slice(0, p.length - file_name.length);
  return { json: { environment: env, test_case: pick, file_name, url: REPO + folder + encodeURIComponent(file_name), webhook } };
});`, [1, 0]);
  N.http(wf, "Download the CV", { method: "GET", url: "={{ $json.url }}", retry: 2 }, [2, 0], {});
  wf.nodes.find((n) => n.name === "Download the CV").parameters.options = { response: { response: { responseFormat: "file", outputPropertyName: "data" } } };
  wf.add("Post it to workflow 1", "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST", url: "={{ $('List the CV files').item.json.webhook }}", authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendBody: true, contentType: "multipart-form-data",
    bodyParameters: { parameters: [
      { parameterType: "formBinaryData", name: "file", inputDataFieldName: "data" },
      { name: "file_name", value: "={{ $('List the CV files').item.json.file_name }}" },
    ] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 8000 } }, response: { response: { neverError: true } }, timeout: 180000 },
  }, [3, 0], { credentials: CRED.secret });
  N.code(wf, "Show results", `return $input.all().map((i, n) => ({ json: { file: $('List the CV files').all()[n].json.file_name, outcome: i.json.outcome, person: i.json.person, note: i.json.note || i.json.error } }));`, [4, 0]);
  wf.chain("Choose what to load (On form submission)", "List the CV files", "Download the CV", "Post it to workflow 1", "Show results");
  return wf;
}

// ---------- write ----------
export const ALL = () => [loader(), cvIntake(), roleIntake(), slackButtons(), ask(), sender(), replies(), errors(), watchdog()];
if (process.argv[1] && process.argv[1].endsWith("build-workflows.mjs")) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith(".json")) fs.unlinkSync(path.join(OUT, f));
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const wf of ALL()) {
    const j = suffixWorkflow(wf.toJSON());
    if (j.name === "AA-RC-1 CV Intake") layoutCvIntake(j);
    for (const n of j.nodes.filter((x) => x.type === "n8n-nodes-base.code")) {
      try { new AsyncFunction("$input", "$json", "$", n.parameters.jsCode); }
      catch (e) { console.error(`Code node "${n.name}" in ${j.name} does not compile: ${e.message}`); process.exit(1); }
    }
    const file = path.join(OUT, wf.name.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+$/, "") + ".json");
    fs.writeFileSync(file, JSON.stringify(j, null, 2));
    console.log(`${path.relative(ROOT, file)}  (${j.nodes.filter((n) => n.type !== "n8n-nodes-base.stickyNote").length} nodes)`);
  }
}
