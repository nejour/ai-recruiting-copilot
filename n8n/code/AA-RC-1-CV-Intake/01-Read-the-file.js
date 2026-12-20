// n8n Code node: "Read the file (Code in JavaScript)" (workflow AA-RC-1 CV Intake)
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


// ===== from lib/files.mjs (tested in tests/) =====

// Reading CV files inside n8n without extra modules.
// n8n Code nodes cannot load zlib, so Word (.docx) files are unzipped here in
// plain JavaScript: a .docx is a zip, and the text lives in word/document.xml.
// PDFs use n8n's "Extract from File" node; scans and images go to Gemini (OCR).

// ---------- file type ----------
function detectKind(fileName, mime, bytes) {
  const name = String(fileName || "").toLowerCase();
  const b = bytes || [];
  const head = (n) => Array.from(b.slice(0, n));
  const isZip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  const isPdf = b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
  const isOle = head(4).join(",") === "208,207,17,224"; // old .doc
  const isPng = b.length > 3 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e;
  const isJpg = b.length > 2 && b[0] === 0xff && b[1] === 0xd8;
  if (isPdf) return { kind: "pdf", mime: "application/pdf" };
  if (isZip && (name.endsWith(".docx") || /wordprocessingml/.test(mime || ""))) return { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  if (isZip) return { kind: "docx", mime: "application/zip" }; // we try; unzip tells us if it is not Word
  if (isPng) return { kind: "image", mime: "image/png" };
  if (isJpg) return { kind: "image", mime: "image/jpeg" };
  if (isOle || name.endsWith(".doc")) return { kind: "unsupported", mime: "application/msword", why: "Old Word format (.doc). Save it as .docx or PDF and upload again." };
  if (name.endsWith(".txt")) return { kind: "text", mime: "text/plain" };
  return { kind: "unsupported", mime: mime || "application/octet-stream", why: `This file type can't be read (${name.split(".").pop() || "unknown"}). Upload a PDF or Word file.` };
}

// ---------- raw DEFLATE (RFC 1951) ----------
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function huffman(lengths) {
  const counts = new Uint16Array(16), offs = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) symbols[offs[lengths[i]]++] = i;
  return { counts, symbols };
}

function inflateRaw(src) {
  let pos = 0, bit = 0;
  const out = [];
  const need = () => { if (pos >= src.length) throw new Error("Corrupt Word file (data ended early)"); };
  const bits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) { need(); v |= ((src[pos] >> bit) & 1) << i; if (++bit === 8) { bit = 0; pos++; } }
    return v;
  };
  const decode = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      need(); code |= (src[pos] >> bit) & 1; if (++bit === 8) { bit = 0; pos++; }
      const c = h.counts[len];
      if (code - c < first) return h.symbols[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error("Corrupt Word file (bad code)");
  };
  let fixedL = null, fixedD = null;
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      if (bit) { bit = 0; pos++; }
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      for (let i = 0; i < len; i++) out.push(src[pos++]);
      continue;
    }
    let lit, dist;
    if (type === 1) {
      if (!fixedL) {
        const l = new Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
        fixedL = huffman(l); fixedD = huffman(new Array(30).fill(5));
      }
      lit = fixedL; dist = fixedD;
    } else if (type === 2) {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const cl = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) cl[CLORDER[i]] = bits(3);
      const clh = huffman(cl);
      const lens = [];
      while (lens.length < hlit + hdist) {
        const sym = decode(clh);
        if (sym < 16) lens.push(sym);
        else if (sym === 16) { const p = lens[lens.length - 1]; for (let r = 3 + bits(2); r > 0; r--) lens.push(p); }
        else if (sym === 17) for (let r = 3 + bits(3); r > 0; r--) lens.push(0);
        else for (let r = 11 + bits(7); r > 0; r--) lens.push(0);
      }
      lit = huffman(lens.slice(0, hlit)); dist = huffman(lens.slice(hlit));
    } else throw new Error("Corrupt Word file (bad block)");
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) out.push(sym);
      else if (sym === 256) break;
      else {
        const s = sym - 257;
        const len = LBASE[s] + bits(LEXT[s]);
        const ds = decode(dist);
        const d = DBASE[ds] + bits(DEXT[ds]);
        const start = out.length - d;
        if (start < 0) throw new Error("Corrupt Word file (bad distance)");
        for (let i = 0; i < len; i++) out.push(out[start + i]);
      }
    }
  }
  return Uint8Array.from(out);
}

// ---------- zip ----------
function unzipEntry(bytes, wanted) {
  const b = bytes;
  const u16 = (o) => b[o] | (b[o + 1] << 8);
  const u32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  // find the central directory (end record is in the last 64 KB)
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a valid Word file (no zip directory)");
  let p = u32(eocd + 16);
  const n = u16(eocd + 10);
  for (let i = 0; i < n; i++) {
    if (u32(p) !== 0x02014b50) throw new Error("Not a valid Word file (bad zip directory)");
    const method = u16(p + 10), csize = u32(p + 20), nlen = u16(p + 28), xlen = u16(p + 30), clen = u16(p + 32), local = u32(p + 42);
    const name = utf8Decode(b.slice(p + 46, p + 46 + nlen));
    if (name === wanted) {
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      const data = b.slice(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error("Unsupported compression in Word file");
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

function decodeEntities(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

// Text of a .docx: paragraphs on their own lines, table cells separated by " | ", headers and footers included.
function docxText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const main = unzipEntry(b, "word/document.xml");
  if (!main) throw new Error("This zip file is not a Word document (no word/document.xml)");
  const parts = [main];
  for (const extra of ["word/header1.xml", "word/header2.xml", "word/footer1.xml"]) {
    try { const x = unzipEntry(b, extra); if (x) parts.push(x); } catch (e) { /* optional parts */ }
  }
  return parts.map((x) => {
    const xml = utf8Decode(x);
    return decodeEntities(xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>|<w:cr\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tc>/g, " | ")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<[^>]+>/g, ""));
  }).join("\n").replace(/[ \t]+\|\s*\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- is this text good enough to trust? ----------
function textQuality(text) {
  const t = String(text || "");
  const letters = (t.match(/\p{L}/gu) || []).length;
  const words = t.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;
  const junk = (t.match(/[\uFFFD\u25A1]/g) || []).length;
  const ok = letters >= 300 && words >= 60 && junk / Math.max(1, letters) < 0.02;
  return { ok, letters, words, why: ok ? null : letters < 300 ? "almost no text (scanned image or empty file)" : "text looks garbled" };
}

// Turn bytes into base64 without Buffer (works in n8n and in the browser).
function toBase64(bytes) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b2 = bytes[i + 1], c = bytes[i + 2];
    out += chars[a >> 2] + chars[((a & 3) << 4) | ((b2 ?? 0) >> 4)]
      + (b2 === undefined ? "=" : chars[((b2 & 15) << 2) | ((c ?? 0) >> 6)])
      + (c === undefined ? "=" : chars[c & 63]);
  }
  return out;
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
}];
