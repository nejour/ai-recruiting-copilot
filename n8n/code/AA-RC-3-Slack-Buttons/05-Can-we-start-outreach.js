// n8n Code node: "Can we start outreach? (Code in JavaScript)" (workflow AA-RC-3 Slack Buttons)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

// ===== from lib/util.mjs (tested in tests/) =====
// Small helpers shared by every workflow. Plain JavaScript with no imports,
// because n8n Code nodes cannot import files: scripts/build-workflows.mjs pastes
// these functions into the Code nodes, so the tested code is the code that runs.

// 53-bit string hash (cyrb53), run twice with different seeds -> 26 hex chars.
// Used only to build dedupe keys, not for security.
function hashText(str) {
  const run = (seed) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  };
  return run(1) + run(7).slice(0, 12);
}

// Trim, collapse spaces, drop control characters (Postgres rejects \u0000), cap length.
function cleanText(v, max = 500) {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) v = v.join(", ");
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

function isEmail(s) {
  return typeof s === "string" && /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i.test(s);
}

function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// --- SQL literals --------------------------------------------------------
// Every value that reaches SQL goes through one of these two functions.
// Single quotes are doubled (standard_conforming_strings is on in Postgres,
// so backslashes are plain characters). This is the only escaping path.
function sqlText(v) {
  if (v === undefined || v === null) return "null";
  return "'" + String(v).replace(/\u0000/g, "").replace(/'/g, "''") + "'";
}

function stripNul(v) {
  if (typeof v === "string") return v.replace(/\u0000/g, "");
  if (Array.isArray(v)) return v.map(stripNul);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) o[k] = stripNul(x);
    return o;
  }
  return v;
}

function sqlJson(obj) {
  return sqlText(JSON.stringify(stripNul(obj ?? null))) + "::jsonb";
}

function addMinutes(date, minutes) {
  return new Date(new Date(date).getTime() + minutes * 60000);
}

function toIso(d) {
  if (d === undefined || d === null || d === "") return null;
  const t = typeof d === "number" ? new Date(d < 1e12 ? d * 1000 : d) : new Date(d);
  return isNaN(t.getTime()) ? null : t.toISOString();
}

function firstName(fullName) {
  const n = cleanText(fullName, 120);
  if (!n) return "there";
  return n.split(" ")[0];
}

function splitName(fullName) {
  const n = cleanText(fullName, 120) || "";
  const parts = n.split(" ");
  return { first: parts[0] || "", last: parts.slice(1).join(" ") };
}

// UTF-8 without TextEncoder/TextDecoder (not every n8n Code sandbox has them).
function utf8Encode(str) {
  const s = String(str), out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.codePointAt(i);
    if (c > 0xffff) i++;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}
function utf8Decode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i++];
    let c;
    if (b < 0x80) c = b;
    else if (b >= 0xf0) c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    else if (b >= 0xe0) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    else if (b >= 0xc0) c = ((b & 31) << 6) | (bytes[i++] & 63);
    else c = 0xfffd;
    s += String.fromCodePoint(c);
  }
  return s;
}

// Text out of any Gemini generateContent answer; throws a readable error.
function geminiText(resp) {
  const c = resp && resp.candidates && resp.candidates[0];
  // Newer "thinking" models (Gemini 3.x) may add thought parts and a thoughtSignature: keep only the answer text.
  const t = c && c.content && c.content.parts && c.content.parts.filter((p) => !p.thought).map((p) => p.text || "").join("");
  if (!t) {
    const why = (resp && resp.promptFeedback && resp.promptFeedback.blockReason) || (c && c.finishReason) || (resp && resp.error && resp.error.message) || "empty answer";
    throw new Error("Gemini gave no answer: " + why);
  }
  return t;
}
function geminiJson(resp) {
  const t = geminiText(resp).trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch (e) { throw new Error("Gemini answer was not valid JSON"); }
}


// ===== from lib/outreach.mjs (tested in tests/) =====
// Outreach email sequence for an approved candidate.
// Written from templates + the facts that matched (no AI text reaches a candidate),
// so every sentence in an email can be traced to the CV and the approved JD.


const STAGES = {
  approved: "Outreach Approved", contacted: "Contacted", replied: "Replied", interviewing: "Interviewing",
  submitted: "Submitted to Client", placed: "Placed", no_response: "Closed - No Response", not_fit: "Closed - Not a Fit",
};
const STAGE_ORDER = ["Shortlisted", STAGES.approved, STAGES.contacted, STAGES.replied, STAGES.interviewing, STAGES.submitted, STAGES.placed, STAGES.no_response, STAGES.not_fit];

// "GoHighLevel 4.5 yrs (FunnelForge Agency, 2022–now)" -> "4.5 years of GoHighLevel at FunnelForge Agency"
function highlightPhrase(reason1) {
  return String(reason1 || "").split(" · ").filter((x) => x.startsWith("✓ ")).map((x) => x.slice(2))
    .map((f) => {
      let m = f.match(/^(.+?) ([\d.]+) yrs? \(since \d{4}, latest at ([^)]+)\)/);
      if (m) return `${m[2]} years of ${m[1]} (most recently at ${m[3]})`;
      m = f.match(/^(.+?) ([\d.]+) yrs?$/);
      if (m) return `${m[2]} years of ${m[1]}`;
      m = f.match(/^(\w+): (.+)$/);
      if (m) return `${m[1]} (${m[2].toLowerCase()})`;
      return f.replace(/ \(listed in skills\)$/, "");
    }).slice(0, 3);
}

function sentenceList(a) {
  if (a.length <= 1) return a.join("");
  return a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
}

const wrap = (html) => `<div style="font:15px/1.55 Arial,sans-serif;color:#1d2433;max-width:600px">${html}</div>`;

// role: { id, title, jd }  cand: { candidate_id, name, email, reason1 }  settings: app_settings row
function planOutreach({ role, cand, pipelineId, settings, now = new Date() }) {
  const days = String(settings.outreach_days || "0,2,5").split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x >= 0).slice(0, 3);
  while (days.length < 3) days.push((days[days.length - 1] || 0) + 3);
  const hi = highlightPhrase(cand.reason1);
  const jd = role.jd || {};
  const me = escapeHtml(settings.recruiter_name || "Sam"), agency = escapeHtml(settings.agency_name || "our agency");
  const name = escapeHtml(firstName(cand.name));
  const title = escapeHtml(role.title);
  const why = hi.length ? `Your CV stood out because of your ${escapeHtml(sentenceList(hi))}.` : "Your CV is a strong fit for what the client needs.";
  const facts = [jd.hours && `Hours: ${escapeHtml(jd.hours)}`, jd.pay && `Pay: ${escapeHtml(jd.pay)}`, jd.employment && `Type: ${escapeHtml(jd.employment)}`].filter(Boolean);
  const sign = `<p>Best,<br>${me}<br>${agency}</p>`;
  const mails = [
    {
      kind: "outreach_1", subject: `Remote ${role.title} role with a US company`,
      html: wrap(`<p>Hi ${name},</p><p>I'm ${me}, a recruiter at ${agency}. One of our US clients is hiring a remote <b>${title}</b>, and I think you could be a great fit. ${why}</p>
${facts.length ? `<ul>${facts.map((f) => `<li>${f}</li>`).join("")}</ul>` : ""}<p>Would you like to hear more? Just reply to this email and I'll send the full details and set up a short call.</p>${sign}`),
    },
    {
      kind: "outreach_2", subject: `Re: Remote ${role.title} role with a US company`,
      html: wrap(`<p>Hi ${name},</p><p>Just checking you saw my note about the remote <b>${title}</b> role. The client is interviewing this month and your background matches well. A one-line reply is enough, and I'll take it from there.</p>${sign}`),
    },
    {
      kind: "outreach_3", subject: `Last note: ${role.title} role`,
      html: wrap(`<p>Hi ${name},</p><p>I don't want to fill your inbox, so this is my last email about the <b>${title}</b> role. If you're interested, reply "yes" and I'll send the details. If not, no reply is needed, and I won't email you about it again.</p>${sign}`),
    },
  ];
  return mails.map((m, i) => ({
    ...m, to_email: cand.email, send_at: addMinutes(now, days[i] * 1440).toISOString(),
    dedupe_key: `outreach:${role.id}:${cand.candidate_id}:${i + 1}`, pipeline_id: pipelineId,
  }));
}


// ===== from lib/ghl.mjs (tested in tests/) =====
// GoHighLevel helpers used inside the workflows.


// Find the pipeline and stage ids by name, so nothing breaks if ids change.
function pickStage(pipelinesResponse, pipelineName, stageName) {
  const norm = (s) => String(s || "").trim().toLowerCase();
  const pipelines = (pipelinesResponse && pipelinesResponse.pipelines) || [];
  const p = pipelines.find((x) => norm(x.name) === norm(pipelineName));
  if (!p) throw new Error(`GoHighLevel pipeline "${pipelineName}" not found. Create it (see the setup guide) or fix the ghl_pipeline_name setting.`);
  const st = (p.stages || []).find((x) => norm(x.name) === norm(stageName));
  if (!st) throw new Error(`Stage "${stageName}" not found in pipeline "${pipelineName}". It has: ${(p.stages || []).map((x) => x.name).join(", ")}.`);
  return { pipelineId: p.id, stageId: st.id };
}

// stage id -> stage name, for syncing manual moves back from GoHighLevel
function stageNames(pipelinesResponse, pipelineName) {
  const p = ((pipelinesResponse && pipelinesResponse.pipelines) || []).find((x) => String(x.name).trim().toLowerCase() === String(pipelineName).trim().toLowerCase());
  const out = {};
  for (const s of (p && p.stages) || []) out[s.id] = s.name;
  return { pipelineId: p ? p.id : null, names: out };
}

const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

function candidateContactBody(c, role, locationId) {
  const { first, last } = splitName(c.name);
  const body = {
    locationId, email: c.email || undefined, phone: c.phone || undefined,
    firstName: first || undefined, lastName: last || undefined, name: c.name,
    source: "AA Recruiting Copilot",
    tags: ["AA-rc-candidate", `AA-rc-role-${slug(role.slug || role.title)}`],
  };
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
  return body;
}

function candidateOpportunityBody({ pipelineId, stageId }, c, role, contactId, locationId) {
  return {
    pipelineId, locationId, contactId, pipelineStageId: stageId, status: "open",
    name: `AA-${c.name} → ${role.title}${role.client_company ? ` (${role.client_company})` : ""}`.slice(0, 120),
  };
}


// ===== from lib/sql.mjs (tested in tests/) =====
// Every SQL statement the workflows run. All values pass through sqlText/sqlJson
// (lib/util.mjs), the only escaping path. The Postgres nodes just run {{ $json.sql }}.


const SQL_SETTINGS = "select * from app_settings";

function sqlRecordEvent(eventKey, kind, payload) {
  return `insert into events (event_key, kind, payload) values (${sqlText(eventKey)}, ${sqlText(kind)}, ${sqlJson(payload)})
on conflict (event_key) do update set times_seen = events.times_seen + 1
returning (xmax = 0) as is_new, times_seen`;
}

// ---------------------------------------------------------------- CV files
// Registers an upload. If the exact same file was already read, returns it (so we don't read it again).
function sqlRegisterFile({ file_name, file_hash, mime, size_bytes }) {
  return `with f as (
  insert into cv_files (file_name, file_hash, mime, size_bytes) values (${sqlText(file_name)}, ${sqlText(file_hash)}, ${sqlText(mime)}, ${Number(size_bytes) || 0})
  returning id
), prev as (
  select id, file_name, candidate_id, version_id, received_at from cv_files
  where file_hash = ${sqlText(file_hash)} and status = 'processed' and outcome <> 'failed'
  order by received_at limit 1
)
select f.id as file_id, prev.id as same_file_id, prev.file_name as same_file_name, prev.candidate_id as same_candidate_id,
       prev.version_id as same_version_id, prev.received_at as same_received_at,
       (select full_name from candidates where id = prev.candidate_id) as same_full_name
from f left join prev on true`;
}

function sqlFileIsCopy(fileId, prev) {
  const when = new Date(prev.same_received_at);
  const note = `Exact same file as ${prev.same_file_name} (already read on ${isNaN(when) ? "an earlier day" : when.toISOString().slice(0, 10)}). Not read again.`;
  return `with u as (
  update cv_files set status = 'processed', outcome = 'duplicate', outcome_note = ${sqlText(note)},
    candidate_id = ${sqlText(prev.same_candidate_id)}::uuid, version_id = ${sqlText(prev.same_version_id)}::uuid, processed_at = now()
  where id = ${sqlText(fileId)}::uuid returning id, candidate_id
), a as (insert into activity (candidate_id, text) select candidate_id, ${sqlText(note)} from u)
select 'duplicate' as outcome, ${sqlText(note)} as note, ${sqlText(prev.same_full_name)} as full_name`;
}

// unreadable (we could not get text) or failed (something broke): never silent, always alerted.
function sqlFileProblem(fileId, fileName, status, problem) {
  const title = status === "unreadable" ? "CV could not be read" : "CV processing failed";
  return `with u as (
  update cv_files set status = ${sqlText(status)}, outcome = ${sqlText(status)}, problem = left(${sqlText(problem)}, 500), processed_at = now()
  where id = ${sqlText(fileId)}::uuid returning id
), a as (
  insert into alerts (alert_key, level, title, details) values (${sqlText("file:" + fileId)}, 'error', ${sqlText(title)}, left(${sqlText(fileName + ": " + problem)}, 600))
  on conflict (alert_key) do nothing
)
select ${sqlText(status)} as outcome, left(${sqlText(problem)}, 500) as note`;
}

function sqlIngest(payload) {
  return `select x->>'outcome' as outcome, x->>'note' as note, x->>'candidate_id' as candidate_id, x->>'version_id' as version_id,
       x->>'full_name' as full_name, x->>'matched_by' as matched_by
from (select ingest_cv(${sqlJson(payload)}) as x) y`;
}

// Everything the search needs, in ONE row (keeps n8n fast): the active CV of each person.
const SQL_LOAD_CANDIDATES = `select coalesce((select json_agg(s order by s.full_name) from search_candidates s), '[]'::json) as candidates,
  (select count(distinct f.file_hash) from cv_files f where f.status in ('unreadable','failed')
     and not exists (select 1 from cv_files g where g.file_hash = f.file_hash and g.status = 'processed'))::int as unreadable`;

// ---------------------------------------------------------------- roles
function sqlCreateRole({ meta, jd, requirements, warnings, understood, slug, transcript }) {
  return `with ins as (
  insert into roles (slug, title, client_company, client_email, transcript_file, transcript_hash, transcript, jd, requirements, warnings, understood)
  values (${sqlText(slug)}, ${sqlText(jd.title)}, ${sqlText(jd.client_company)}, ${sqlText(jd.client_email)}, ${sqlText(meta.file_name)},
          ${sqlText(meta.transcript_hash)}, ${sqlText(transcript)}, ${sqlJson(jd)}, ${sqlJson(requirements)}, ${sqlJson(warnings)}, ${sqlText(understood)})
  on conflict (transcript_hash) do nothing
  returning *, true as is_new
)
select * from ins
union all
select r.*, false as is_new from roles r where r.transcript_hash = ${sqlText(meta.transcript_hash)} and not exists (select 1 from ins)`;
}

const sqlFindRoleByHash = (hash) => `select id, title, status from roles where transcript_hash = ${sqlText(hash)}`;

function sqlSaveSlackTs(roleId, field, channel, ts) {
  const col = field === "shortlist" ? "shortlist_ts" : "slack_ts";
  return `update roles set ${col} = ${sqlText(ts)}, slack_channel = coalesce(slack_channel, ${sqlText(channel)}) where id = ${sqlText(roleId)}::uuid returning id`;
}

// Approve or reject a JD. Only works once, and only with the button's secret token.
function sqlDecideRole(roleId, token, decision, user) {
  const approve = decision === "approve";
  return `with r as (
  update roles set
    status = ${approve ? "'open'" : "'rejected'"},
    ${approve ? "approved_by" : "rejected_by"} = ${sqlText(user)},
    ${approve ? "approved_at" : "rejected_at"} = now()
  where id = ${sqlText(roleId)}::uuid and approval_token = ${sqlText(token)} and status = 'jd_pending'
  returning *
), a as (insert into activity (role_id, text) select id, ${sqlText((approve ? "JD approved by " : "JD rejected by ") + user)} from r)
select coalesce((select row_to_json(r) from r), null) as role, (select count(*) from r)::int = 1 as changed,
  (select row_to_json(x) from (select id, status, approved_by, rejected_by, approval_token = ${sqlText(token)} as token_ok from roles where id = ${sqlText(roleId)}::uuid) x) as current`;
}

// The JD email to the client goes through the outbox like every other email.
function sqlQueueClientJd(roleId, toEmail, subject, html) {
  return `insert into messages (role_id, kind, to_email, subject, body_html, dedupe_key)
select ${sqlText(roleId)}::uuid, 'client_jd', ${sqlText(toEmail)}, ${sqlText(subject)}, ${sqlText(html)}, ${sqlText("role:" + roleId + ":client_jd")}
where ${sqlText(toEmail)} is not null
on conflict (dedupe_key) do nothing returning id`;
}

function sqlSaveShortlist(roleId, items) {
  // (a statement can't see rows it inserts itself, so new rows come from "ins" and old ones from the table)
  const values = items.map((it) => `(${sqlText(roleId)}::uuid, ${sqlText(it.candidate_id)}::uuid, ${sqlText(it.version_id)}::uuid, ${Number(it.rank)}, ${Number(it.score)},
    ${sqlText(it.label)}, ${sqlText(it.reason1)}, ${sqlText(it.reason2)}, ${sqlText(it.cv)})`).join(",\n  ");
  const cols = "id, rank, score, label, reason1, reason2, cv_label, status, decided_by, approval_token, candidate_id";
  return `with ins as (
  ${items.length ? `insert into shortlist_items (role_id, candidate_id, version_id, rank, score, label, reason1, reason2, cv_label) values
  ${values}
  on conflict (role_id, candidate_id) do nothing returning ${cols}` : `select ${cols} from shortlist_items where false`}
), allrows as (
  select ${cols} from shortlist_items where role_id = ${sqlText(roleId)}::uuid
  union all select ${cols} from ins
)
select coalesce((select json_agg(x order by x.rank) from (
  select a.id, a.rank, a.score, a.label, a.reason1, a.reason2, a.cv_label, a.status, a.decided_by, a.approval_token, c.full_name as name
  from allrows a join candidates c on c.id = a.candidate_id) x), '[]'::json) as items,
  (select row_to_json(r) from (select id, title, client_company, understood, slack_channel, shortlist_ts, jd from roles where id = ${sqlText(roleId)}::uuid) r) as role`;
}

function sqlLoadShortlistBody(roleId) {
  return `select coalesce((select json_agg(x order by x.rank) from (
  select s.id, s.rank, s.score, s.label, s.reason1, s.reason2, s.cv_label, s.status, s.decided_by, s.approval_token, c.full_name as name
  from shortlist_items s join candidates c on c.id = s.candidate_id where s.role_id = ${sqlText(roleId)}::uuid) x), '[]'::json) as items,
  (select row_to_json(r) from (select id, title, client_company, understood, slack_channel, shortlist_ts, jd from roles where id = ${sqlText(roleId)}::uuid) r) as role`;
}
const sqlLoadShortlist = (roleId) => sqlLoadShortlistBody(roleId);

// Context for a candidate button: the shortlist row, the person's current CV facts, the role.
function sqlCandidateContext(itemId) {
  return `select s.id as item_id, s.status, s.approval_token, s.role_id, s.candidate_id, s.reason1, s.cv_label, s.decided_by,
  c.full_name as name, c.ghl_contact_id, coalesce(v.profile->>'email', c.emails[1]) as email, v.profile->>'phone' as phone,
  r.title, r.slug, r.client_company, r.jd, r.status as role_status, r.slack_channel, r.shortlist_ts
from shortlist_items s join candidates c on c.id = s.candidate_id join roles r on r.id = s.role_id
left join cv_versions v on v.id = c.active_version_id
where s.id = ${sqlText(itemId)}::uuid`;
}

// Approve (or skip) a candidate. Approve = pipeline row + 3 outreach emails in the outbox, all at once, only once.
function sqlDecideCandidate(itemId, token, decision, user, mails) {
  const approve = decision === "approve";
  const msgValues = (mails || []).map((m) => `(${sqlText(m.kind)}, ${sqlText(m.to_email)}, ${sqlText(m.subject)}, ${sqlText(m.html)}, ${sqlText(m.send_at)}::timestamptz, ${sqlText(m.dedupe_key)})`).join(",\n    ");
  return `with s as (
  update shortlist_items set status = ${approve ? "'approved'" : "'skipped'"}, decided_by = ${sqlText(user)}, decided_at = now()
  where id = ${sqlText(itemId)}::uuid and approval_token = ${sqlText(token)} and status = 'proposed'
  returning id, role_id, candidate_id
)${approve ? `, p as (
  insert into pipeline (candidate_id, role_id, stage, to_email)
  select candidate_id, role_id, 'Outreach Approved', ${sqlText((mails && mails[0] && mails[0].to_email) || null)} from s
  on conflict (candidate_id, role_id) do update set stage = pipeline.stage
  returning id
), m as (
  insert into messages (pipeline_id, role_id, kind, to_email, subject, body_html, send_at, dedupe_key)
  select p.id, s.role_id, v.kind, v.to_email, v.subject, v.body_html, v.send_at, v.dedupe_key
  from p, s, (values
    ${msgValues}
  ) as v(kind, to_email, subject, body_html, send_at, dedupe_key)
  on conflict (dedupe_key) do nothing returning id
)` : ""}, a as (insert into activity (role_id, candidate_id, text) select role_id, candidate_id, ${sqlText((approve ? "Outreach approved by " : "Skipped by ") + user)} from s)
select (select count(*) from s)::int = 1 as changed${approve ? ", (select id from p) as pipeline_id, (select count(*) from m)::int as queued" : ""}`;
}

function sqlSaveGhlIds(pipelineId, candidateId, contactId, opportunityId) {
  return `with p as (update pipeline set ghl_contact_id = ${sqlText(contactId)}, ghl_opportunity_id = ${sqlText(opportunityId)} where id = ${sqlText(pipelineId)}::uuid returning id)
update candidates set ghl_contact_id = ${sqlText(contactId)} where id = ${sqlText(candidateId)}::uuid returning id`;
}

// ---------------------------------------------------------------- the sender (outbox)
function sqlClaimDue(limit = 20) {
  return `with s as (select * from app_settings),
hb as (insert into heartbeats (name, last_run_at) values ('sender', now()) on conflict (name) do update set last_run_at = now()),
due as (
  select m.id,
    case
      when m.pipeline_id is not null and pl.replied_at is not null then 'candidate already replied'
      when m.pipeline_id is not null and pl.stage not in ('Outreach Approved', 'Contacted') then 'candidate moved to ' || pl.stage
      when m.role_id is not null and r.status not in ('open', 'filled') then 'role is ' || r.status
      when m.send_at < now() - interval '24 hours' then 'more than 24 hours late'
    end as skip_reason
  from messages m
  left join pipeline pl on pl.id = m.pipeline_id
  left join roles r on r.id = m.role_id
  where m.status = 'pending' and m.send_at <= now()
  order by m.send_at limit ${Number(limit)}
  for update of m skip locked
),
upd as (
  update messages m set
    status = case when due.skip_reason is null then 'sending' else 'cancelled' end,
    cancel_reason = due.skip_reason,
    cancelled_at = case when due.skip_reason is null then null else now() end,
    attempts = m.attempts + case when due.skip_reason is null then 1 else 0 end,
    claimed_at = now(),
    sent_to = coalesce(nullif(trim(s.test_recipient), ''), m.to_email),
    sent_subject = case when nullif(trim(s.test_recipient), '') is null then m.subject else '[TEST for ' || m.to_email || '] ' || m.subject end
  from due, s where m.id = due.id
  returning m.id, m.kind, m.pipeline_id, m.sent_to, m.sent_subject, m.body_html, m.attempts, due.skip_reason
)
select id, kind, pipeline_id, sent_to, sent_subject, body_html, attempts from upd where skip_reason is null order by id`;
}

// After a send: remember the Gmail thread (to spot replies); email 1 moves the candidate to Contacted.
function sqlMarkSent(messageId, gmailId, threadId) {
  return `with m as (
  update messages set status = 'sent', sent_at = now(), gmail_id = ${sqlText(gmailId)}, thread_id = ${sqlText(threadId)}
  where id = ${Number(messageId)} and status = 'sending' returning id, kind, pipeline_id, role_id
), p as (
  update pipeline pl set stage = 'Contacted', stage_changed_at = now()
  from m where pl.id = m.pipeline_id and m.kind = 'outreach_1' and pl.stage = 'Outreach Approved'
  returning pl.id, pl.ghl_opportunity_id, pl.candidate_id
), a as (insert into activity (role_id, candidate_id, text) select m.role_id, p.candidate_id, 'Outreach email 1 sent' from m join p on true)
select m.id, m.kind, (select count(*) from p)::int = 1 as moved_to_contacted, (select ghl_opportunity_id from p) as ghl_opportunity_id from m`;
}

function sqlMarkFailed(messageId, error) {
  return `with m as (
  update messages set
    status = case when attempts >= 3 then 'failed' else 'pending' end,
    send_at = case when attempts >= 3 then send_at else now() + make_interval(mins => power(2, attempts)::int) end,
    last_error = left(${sqlText(error)}, 500)
  where id = ${Number(messageId)} and status = 'sending'
  returning id, kind, status, attempts, sent_to, last_error
), al as (
  insert into alerts (alert_key, level, title, details)
  select 'msg-failed:' || id, 'error', 'Email could not be sent', kind || ' to ' || sent_to || ' failed ' || attempts || ' times: ' || coalesce(last_error, '')
  from m where status = 'failed' on conflict (alert_key) do nothing returning title, details
)
select m.id, m.status, m.attempts, (select count(*) from al)::int > 0 as alert, (select title from al) as title, (select details from al) as details from m`;
}

// ---------------------------------------------------------------- replies stop the sequence
function sqlReply(ev) {
  return `with hit as (
  select m.pipeline_id, m.role_id, m.kind from messages m where m.thread_id = ${sqlText(ev.thread_id)} and m.status = 'sent' order by m.sent_at desc limit 1
), p as (
  update pipeline pl set replied_at = coalesce(pl.replied_at, now()),
    stage = case when pl.stage in ('Outreach Approved', 'Contacted') then 'Replied' else pl.stage end, stage_changed_at = now()
  from hit where pl.id = hit.pipeline_id and pl.replied_at is null
  returning pl.id, pl.candidate_id, pl.role_id, pl.ghl_opportunity_id, pl.ghl_contact_id
), c as (
  update messages set status = 'cancelled', cancel_reason = 'candidate replied', cancelled_at = now()
  where pipeline_id in (select id from p) and status = 'pending' returning id
), a as (insert into activity (role_id, candidate_id, text) select role_id, candidate_id, 'Candidate replied: outreach stopped' from p)
select (select kind from hit) as kind, (select count(*) from p)::int = 1 as stopped, (select count(*) from c)::int as cancelled,
  (select ghl_opportunity_id from p) as ghl_opportunity_id, (select ghl_contact_id from p) as ghl_contact_id,
  (select full_name from candidates where id = (select candidate_id from p)) as name,
  (select r.title from roles r where r.id = coalesce((select role_id from p), (select role_id from hit))) as role_title`;
}

// ---------------------------------------------------------------- watchdog
function sqlWatchdog() {
  return `with s as (select * from app_settings),
silent as (
  update pipeline pl set stage = 'Closed - No Response', stage_changed_at = now()
  from s where pl.stage = 'Contacted' and pl.replied_at is null
    and not exists (select 1 from messages m where m.pipeline_id = pl.id and m.status in ('pending','sending'))
    and (select max(sent_at) from messages m where m.pipeline_id = pl.id) < now() - make_interval(days => coalesce(nullif(s.no_response_days, '')::int, 4))
  returning pl.id, pl.ghl_opportunity_id, pl.candidate_id, pl.role_id
),
found as (
  select 'file-stuck:' || id as alert_key, 'error' as level, 'CV stuck while reading' as title, file_name || ' was received ' || to_char(received_at, 'YYYY-MM-DD HH24:MI') || ' and never finished. Upload it again.' as details
    from cv_files where status = 'received' and received_at < now() - interval '15 minutes'
  union all
  select 'msg-stuck:' || id, 'error', 'Email stuck in sending', kind || ' to ' || coalesce(sent_to, to_email) || ' has been sending since ' || to_char(claimed_at, 'HH24:MI') || '. Check Gmail before resending.'
    from messages where status = 'sending' and claimed_at < now() - interval '10 minutes'
  union all
  select 'msg-overdue:' || id, 'warn', 'Email overdue', kind || ' to ' || to_email || ' was due ' || to_char(send_at, 'YYYY-MM-DD HH24:MI') || ' and is still waiting.'
    from messages where status = 'pending' and send_at < now() - interval '15 minutes'
  union all
  select 'sender-down:' || to_char(now(), 'YYYY-MM-DD-HH24'), 'error', 'Email sender not running', 'The Email Sender workflow last ran ' || coalesce(to_char((select last_run_at from heartbeats where name = 'sender'), 'YYYY-MM-DD HH24:MI'), 'never') || '. Check it is active in n8n.'
    where coalesce((select last_run_at from heartbeats where name = 'sender'), 'epoch') < now() - interval '10 minutes'
      and exists (select 1 from messages where status = 'pending')
  union all
  select 'jd-waiting:' || id, 'warn', 'JD waiting for approval', title || ' (' || coalesce(client_company, '') || ') has been waiting in Slack for over 24 hours.'
    from roles where status = 'jd_pending' and created_at < now() - interval '24 hours'
  union all
  select 'closed-silent:' || id, 'info', 'No reply after the full sequence', 'Moved to Closed - No Response.' from silent
),
ins as (insert into alerts (alert_key, level, title, details) select * from found on conflict (alert_key) do nothing returning *)
select alert_key, level, title, details, null::text as ghl_opportunity_id from ins
union all
select null, null, null, null, ghl_opportunity_id from silent where ghl_opportunity_id is not null`;
}

// GoHighLevel -> our pipeline table: manual moves (Interviewing, Placed...) made by recruiters in GHL.
function sqlSyncStages(rows) {
  if (!rows.length) return "select 0 as updated";
  const values = rows.map((r) => `(${sqlText(r.opportunity_id)}, ${sqlText(r.stage)})`).join(", ");
  return `with v(opp, stage) as (values ${values}),
u as (update pipeline pl set stage = v.stage, stage_changed_at = now() from v where pl.ghl_opportunity_id = v.opp and pl.stage <> v.stage returning pl.id)
select count(*)::int as updated from u`;
}

function sqlRecordAlert(key, level, title, details) {
  return `insert into alerts (alert_key, level, title, details) values (${sqlText(key)}, ${sqlText(level)}, ${sqlText(title)}, left(${sqlText(details)}, 800))
on conflict (alert_key) do nothing returning alert_key`;
}

function sqlLogAsk(source, user, question, understood, result) {
  return `insert into ask_log (source, asked_by, question, understood, result) values (${sqlText(source)}, ${sqlText(user)}, ${sqlText(question)}, ${sqlText(understood)}, ${sqlJson(result)}) returning id`;
}

function sqlSaveTestRun(score, total, details) {
  return `insert into test_runs (score, total, details) values (${Number(score)}, ${Number(total)}, ${sqlJson(details)}) returning id, run_at`;
}


// ===== this step =====
const c = $input.first().json || {};
const a = $("Check it's really Slack (Code in JavaScript)").first().json.a;
const s = $('Load settings (Execute a SQL query)').first().json;
const say = (t) => [{ json: { ok: false, response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: t } } }];
if (!c.item_id) return say('This shortlist entry no longer exists.');
if (c.approval_token !== a.token) return say('⛔ This button is not valid.');
if (c.status !== 'proposed') return say(c.status === 'approved' ? 'Already approved by <@' + c.decided_by + '>.' : 'Already skipped by <@' + c.decided_by + '>.');
if (c.role_status !== 'open') return say('The role is ' + c.role_status + ', so outreach is not allowed.');
if (a.action === 'cand_skip') return [{ json: { ok: true, approve: false, c, sql: sqlDecideCandidate(c.item_id, a.token, 'skip', a.user_id, []) } }];
if (!c.email) return say("⚠️ " + c.name + "'s CV has no email address, so no email sequence can start. Contact them another way, or upload a CV with an email.");
const mails = planOutreach({ role: { id: c.role_id, title: c.title, jd: c.jd }, cand: { candidate_id: c.candidate_id, name: c.name, email: c.email, reason1: c.reason1 }, settings: s });
return [{ json: { ok: true, approve: true, c, sql: sqlDecideCandidate(c.item_id, a.token, 'approve', a.user_id, mails),
  contact: candidateContactBody({ name: c.name, email: c.email, phone: c.phone }, { slug: c.slug, title: c.title }, s.ghl_location_id) } }];
