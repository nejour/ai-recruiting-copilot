// n8n Code node: "Pick stage: Outreach Approved (Code in JavaScript)" (workflow AA-RC-3 Slack Buttons)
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


// ===== this step =====
const s = $('Load settings (Execute a SQL query)').first().json;
const d = $('Can we start outreach? (Code in JavaScript)').first().json;
const contact = $('GHL: create/update contact (HTTP Request)').first().json;
const contactId = (contact.contact && contact.contact.id) || contact.id || null;
try {
  if (!contactId) throw new Error('contact not created: ' + JSON.stringify(contact).slice(0, 200));
  const ids = pickStage($input.first().json, s.ghl_pipeline_name, 'Outreach Approved');
  return [{ json: { ok: true, contactId, opp: candidateOpportunityBody(ids, { name: d.c.name }, { title: d.c.title, client_company: d.c.client_company }, contactId, s.ghl_location_id) } }];
} catch (e) { return [{ json: { ok: false, contactId, error: e.message } }]; }
