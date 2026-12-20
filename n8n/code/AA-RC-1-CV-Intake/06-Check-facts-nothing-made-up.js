// n8n Code node: "Check facts (nothing made up) (Code in JavaScript)" (workflow AA-RC-1 CV Intake)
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


// ===== from lib/taxonomy.mjs (tested in tests/) =====
// The skill and language vocabulary. One canonical name per skill, with the
// spellings people actually use in CVs and questions ("GHL", "QBO", "NodeJS"...).
// Code (not the AI) decides what a word means, so "Salesforce CPQ" can never be
// quietly widened to "Salesforce".

const SKILLS = {
  "GoHighLevel": ["gohighlevel", "go high level", "go highlevel", "highlevel", "high level crm", "ghl", "leadconnector"],
  "Zapier": ["zapier"],
  "Make": ["make.com", "integromat"],
  "n8n": ["n8n"],
  "ClickFunnels": ["clickfunnels", "click funnels"],
  "Kajabi": ["kajabi"],
  "ActiveCampaign": ["activecampaign", "active campaign"],
  "HubSpot": ["hubspot", "hub spot"],
  "Twilio": ["twilio"],
  "Webhooks": ["webhooks", "webhook", "rest apis", "rest api"],
  "Email marketing": ["email marketing", "drip campaigns", "newsletters", "email sequences"],
  "WordPress": ["wordpress"],
  "Customer Success": ["customer success", "customer success manager", "csm"],
  "Zendesk": ["zendesk"],
  "Intercom": ["intercom"],
  "Salesforce": ["salesforce", "sfdc"],
  "Freshdesk": ["freshdesk"],
  "Onboarding": ["onboarding", "onboarded"],
  "Account management": ["account management", "account manager", "book of accounts"],
  "Gainsight": ["gainsight"],
  "Jira": ["jira"],
  "React": ["react", "react.js", "reactjs", "react js"],
  "Node.js": ["node.js", "nodejs", "node js"],
  "TypeScript": ["typescript"],
  "PostgreSQL": ["postgresql", "postgres", "psql"],
  "AWS": ["aws", "amazon web services"],
  "Python": ["python"],
  "Django": ["django"],
  "Next.js": ["next.js", "nextjs"],
  "Docker": ["docker"],
  "MongoDB": ["mongodb", "mongo"],
  "GraphQL": ["graphql"],
  "Vue.js": ["vue.js", "vuejs", "vue"],
  "PHP": ["php"],
  "Laravel": ["laravel"],
  "JavaScript": ["javascript"],
  "Meta Ads": ["meta ads", "meta ad", "facebook ads", "facebook ad", "facebook & instagram ads", "facebook and instagram ads", "fb ads", "instagram ads", "meta advertising"],
  "Google Ads": ["google ads", "google ad", "google adwords", "adwords", "local services ads"],
  "TikTok Ads": ["tiktok ads", "tik tok ads"],
  "Google Analytics": ["google analytics", "ga4"],
  "Looker Studio": ["looker studio", "google data studio", "data studio"],
  "Copywriting": ["copywriting", "ad copy", "copywriter"],
  "Shopify": ["shopify"],
  "LinkedIn Ads": ["linkedin ads"],
  "Executive Assistant": ["executive assistant", "exec assistant", "executive assistants"],
  "QuickBooks Online": ["quickbooks online", "quickbooks", "qbo", "quick books"],
  "Xero": ["xero"],
  "Calendar management": ["calendar management", "managed calendars", "calendars across"],
  "Google Workspace": ["google workspace", "g suite", "gsuite"],
  "Microsoft Office": ["microsoft office", "ms office", "excel"],
  "Bookkeeping": ["bookkeeping", "bookkeeper", "keep our books", "kept the books"],
  "Data entry": ["data entry"],
  "Clio": ["clio"],
};

// "Make" is also an ordinary English verb, so it only counts in these shapes:
// "Make.com", "Integromat", "Make scenarios", or as an item in a list ("Tools: Make, Zapier").
const SPECIAL = {
  "Make": /([Mm]ake\.com|[Ii]ntegromat|\bMake\b(?=\s+scenarios?)|(?:^|[,:|•\n]\s*|[-–]\s+)Make\b(?=\s*(?:[,|)\n(]|$)))/m,
};

const LANGUAGES = {
  "English": ["english"], "Arabic": ["arabic", "arabe"], "French": ["french", "français", "francais"],
  "Spanish": ["spanish", "español", "espanol", "castellano"], "Portuguese": ["portuguese", "português", "portugues"],
  "Tagalog": ["tagalog", "filipino"], "Urdu": ["urdu"], "Hindi": ["hindi"], "Malayalam": ["malayalam"],
  "Swahili": ["swahili", "kiswahili"], "Zulu": ["zulu", "isizulu"], "Polish": ["polish"], "Romanian": ["romanian"],
  "Twi": ["twi"], "German": ["german", "deutsch"], "Italian": ["italian"], "Turkish": ["turkish"], "Russian": ["russian"],
  "Mandarin": ["mandarin", "chinese"], "Japanese": ["japanese"], "Dutch": ["dutch"], "Bengali": ["bengali"],
};

const LEVEL_RANK = { basic: 1, professional: 2, fluent: 3, native: 4 };
const LEVEL_WORDS = { basic: "basic", professional: "conversational", fluent: "fluent", native: "native" };

// "C1", "mother tongue", "B2", "conversational"... -> native | fluent | professional | basic
function normalizeLevel(raw) {
  const s = String(raw || "").toLowerCase();
  if (!s.trim()) return "professional";
  if (/native|mother tongue|first language|bilingual/.test(s)) return "native";
  if (/\bc2\b|\bc1\b|fluent|full professional|advanced|proficient|excellent/.test(s)) return "fluent";
  if (/\ba1\b|\ba2\b|basic|beginner|elementary|limited|some\b|learning/.test(s)) return "basic";
  return "professional"; // b1/b2, intermediate, conversational, good, working proficiency
}

function normText(s) {
  return " " + String(s || "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9+#.&]+/g, " ")
    .replace(/\.(\s|$)/g, " ")
    .replace(/\s+/g, " ").trim() + " ";
}

const ALIAS_INDEX = (() => {
  const idx = [];
  for (const [name, aliases] of Object.entries(SKILLS)) for (const a of [name, ...aliases]) idx.push([normText(a).trim(), name]);
  return idx.sort((x, y) => y[0].length - x[0].length);
})();

// Exact term -> canonical skill name, or null. "GHL" -> "GoHighLevel"; "Salesforce CPQ" -> null.
function canonicalSkill(term) {
  const t = normText(term).trim();
  if (!t) return null;
  for (const [a, name] of ALIAS_INDEX) if (a === t) return name;
  return null;
}

function canonicalLanguage(term) {
  const t = normText(term).trim();
  for (const [name, aliases] of Object.entries(LANGUAGES)) if (t === normText(name).trim() || aliases.some((a) => normText(a).trim() === t)) return name;
  return null;
}

// Does this text mention the skill (any spelling)? Used to check the AI did not invent a skill.
function textMentionsSkill(text, skill) {
  if (SPECIAL[skill]) return SPECIAL[skill].test(String(text || ""));
  const n = normText(text);
  const aliases = [skill, ...(SKILLS[skill] || [])];
  return aliases.some((a) => {
    const t = normText(a).trim();
    // very short aliases ("ts", "js", "csm") only count as whole words in a list-like context
    if (t.length <= 3 && !/\d/.test(t)) return new RegExp(`(?:^|[\\s,(/|])${t}(?:$|[\\s,)/|])`).test(n) && n.includes(` ${t} `);
    return n.includes(` ${t} `);
  });
}

// All canonical skills a text mentions.
function skillsInText(text) {
  return Object.keys(SKILLS).filter((s) => textMentionsSkill(text, s));
}

function textHasPhrase(text, phrase) {
  const p = normText(phrase).trim();
  return !!p && normText(text).includes(` ${p} `);
}


// ===== from lib/profile.mjs (tested in tests/) =====
// CV -> candidate profile.
// Gemini reads the CV text and returns JSON (shape below). Code then checks every
// fact against the CV text before it is stored: a skill that is not written in
// the CV is dropped, years are computed by code from job dates (never by the AI),
// and the identity (email / phone / name) must appear in the text.


const PROFILE_PROMPT = `You read one CV (resume) and return the facts in it as JSON.
Rules:
- Copy facts only. Never guess or add anything that is not written in the CV.
- Dates: write "YYYY-MM". If only a year is written, write "YYYY". For a current job ("Present", "now", "current", "today") write "present".
- For each job, "skills" lists only tools/skills written inside that job's own lines (title, bullets, "Tools:" line).
- "evidence" for a job: copy 1-3 lines of that job exactly as written in the CV.
- "cv_date": the date the CV says it was last updated (e.g. "Last updated: March 2025", "Rev. 2026-04"), as "YYYY-MM", or "" if none.
- Languages: copy the level words exactly as written (e.g. "C1", "Mother tongue", "Conversational").
- If the CV has no email or phone, leave it "".`;

const PROFILE_SCHEMA = {
  type: "OBJECT",
  properties: {
    full_name: { type: "STRING" },
    email: { type: "STRING" },
    phone: { type: "STRING" },
    linkedin: { type: "STRING" },
    city: { type: "STRING" },
    country: { type: "STRING" },
    headline: { type: "STRING" },
    cv_date: { type: "STRING" },
    jobs: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" }, company: { type: "STRING" },
          start: { type: "STRING" }, end: { type: "STRING" },
          skills: { type: "ARRAY", items: { type: "STRING" } },
          evidence: { type: "STRING" },
        },
        required: ["title", "company", "start", "end", "skills", "evidence"],
      },
    },
    skills_listed: { type: "ARRAY", items: { type: "STRING" } },
    languages: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, level: { type: "STRING" } }, required: ["name", "level"] } },
    education: { type: "STRING" },
    availability: { type: "STRING" },
    rate_usd_per_hour: { type: "NUMBER" },
  },
  required: ["full_name", "email", "phone", "cv_date", "jobs", "skills_listed", "languages"],
};

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

// "2020-03", "03/2020", "Mar 2020", "March 2020", "2020", "present" -> "YYYY-MM" | "present" | null
function parseMonth(raw, { end = false } = {}) {
  const s = String(raw || "").trim().toLowerCase().replace(/\./g, "");
  if (!s) return null;
  if (/^(present|now|current|currently|today|ongoing|to date)$/.test(s)) return "present";
  let m = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return mk(+m[1], +m[2]);
  m = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return mk(+m[2], +m[1]);
  m = s.match(/^([a-z]{3,9})\s+(\d{4})$/);
  if (m && MONTHS[m[1].slice(0, 4)] !== undefined) return mk(+m[2], MONTHS[m[1].slice(0, 4)]);
  if (m && MONTHS[m[1].slice(0, 3)]) return mk(+m[2], MONTHS[m[1].slice(0, 3)]);
  m = s.match(/^(\d{4})$/);
  if (m) return mk(+m[1], end ? 12 : 1); // a bare year: count from January to December
  return null;
}
function mk(y, mo) {
  if (y < 1970 || y > 2100 || mo < 1 || mo > 12) return null;
  return `${y}-${String(mo).padStart(2, "0")}`;
}
const monthIndex = (ym) => { const [y, m] = ym.split("-").map(Number); return y * 12 + (m - 1); };
const ymOf = (idx) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;

function phoneKey(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-9) : null;
}
function emailKey(e) {
  const s = String(e || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(s) ? s : null;
}
function nameKey(n) {
  return normText(n).trim().split(" ").filter((w) => w.length > 1).join(" ") || null;
}

// raw: Gemini's JSON. text: the CV text it was given. fallbackDate: upload time.
// Returns { profile, dropped: [...facts removed because they are not in the CV], problems: [...] }
function validateProfile(raw, text, { fallbackDate = new Date().toISOString(), fileName = "" } = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const dropped = [], problems = [];
  const nt = normText(text);

  const name = cleanText(r.full_name, 120);
  const nameOk = !!name && name.split(/\s+/).filter((w) => w.length > 1).every((w) => nt.includes(normText(w).trim()));
  if (!nameOk) problems.push(name ? `name "${name}" is not written in the CV` : "no name found");

  let email = emailKey(r.email);
  if (email && !String(text).toLowerCase().includes(email)) { dropped.push(`email ${email} (not in CV)`); email = null; }
  let phone = cleanText(r.phone, 40);
  const pk = phoneKey(phone);
  if (pk && !String(text).replace(/\D/g, "").includes(pk)) { dropped.push(`phone ${phone} (not in CV)`); phone = null; }

  const cvDate = parseMonth(r.cv_date);
  const fallback = String(fallbackDate).slice(0, 7);
  const asOf = cvDate && cvDate !== "present" ? cvDate : fallback;

  const jobs = [];
  for (const j of Array.isArray(r.jobs) ? r.jobs : []) {
    const start = parseMonth(j.start);
    let end = parseMonth(j.end, { end: true });
    if (!start || start === "present") { dropped.push(`job "${j.title}" (no readable start date)`); continue; }
    if (!end) { dropped.push(`job "${j.title}" (no readable end date)`); continue; }
    const endYm = end === "present" ? asOf : end;
    if (monthIndex(endYm) < monthIndex(start)) { dropped.push(`job "${j.title}" (ends before it starts)`); continue; }
    const evidence = cleanText(j.evidence, 1200) || "";
    // a job skill must be written in the job's own lines AND in the CV
    const local = `${j.title || ""} ${j.company || ""} ${evidence}`;
    const skills = [];
    for (const s of Array.isArray(j.skills) ? j.skills : []) {
      const c = canonicalSkill(s) || canonicalSkill(String(s).replace(/\s*\(.*\)$/, ""));
      if (!c) continue; // not in our vocabulary: still searchable as plain text
      if (!textMentionsSkill(text, c)) { dropped.push(`${c} in job "${j.title}" (not in CV)`); continue; }
      if (!textMentionsSkill(local, c)) { dropped.push(`${c} in job "${j.title}" (not in that job's lines)`); continue; }
      if (!skills.includes(c)) skills.push(c);
    }
    // the title itself is evidence ("Executive Assistant", "Customer Success Manager")
    for (const c of skillsInText(j.title || "")) if (!skills.includes(c) && textMentionsSkill(text, c)) skills.push(c);
    jobs.push({ title: cleanText(j.title, 120), company: cleanText(j.company, 120), start, end, end_used: endYm, skills, evidence: evidence.slice(0, 300) });
  }
  jobs.sort((a, b) => monthIndex(b.start) - monthIndex(a.start));

  // skills: AI list + job skills + everything our vocabulary finds in the text (all must be in the CV)
  const listed = new Set();
  for (const s of [...(Array.isArray(r.skills_listed) ? r.skills_listed : [])]) {
    const c = canonicalSkill(s);
    if (c && textMentionsSkill(text, c)) listed.add(c); else if (c) dropped.push(`${c} (not in CV)`);
  }
  for (const c of skillsInText(text)) listed.add(c);

  const languages = [];
  for (const l of Array.isArray(r.languages) ? r.languages : []) {
    const n = canonicalLanguage(l.name);
    if (!n) continue;
    if (!nt.includes(` ${normText(n).trim()} `) && !(n === "Tagalog" && nt.includes(" filipino "))) { dropped.push(`language ${n} (not in CV)`); continue; }
    const level = normalizeLevel(l.level);
    const prev = languages.find((x) => x.name === n);
    if (prev) { if (rank(level) > rank(prev.level)) prev.level = level; } else languages.push({ name: n, level, as_written: cleanText(l.level, 60) });
  }

  const skill_months = computeSkillMonths(jobs);
  for (const s of Object.keys(skill_months)) listed.add(s);
  const total_months = unionMonths(jobs.map((j) => [j.start, j.end_used]));

  const profile = {
    full_name: name, email, phone, phone_key: phoneKey(phone), name_key: nameKey(name),
    linkedin: cleanText(r.linkedin, 200), city: cleanText(r.city, 80), country: cleanText(r.country, 80),
    headline: cleanText(r.headline, 160) || (jobs[0] && jobs[0].title) || null,
    cv_date: cvDate && cvDate !== "present" ? cvDate : null, as_of: asOf,
    jobs, skills: [...listed].sort(), skill_months, total_months, languages,
    education: cleanText(r.education, 200), availability: cleanText(r.availability, 120),
    rate: Number.isFinite(Number(r.rate_usd_per_hour)) && Number(r.rate_usd_per_hour) > 0 ? Number(r.rate_usd_per_hour) : null,
    file_name: cleanText(fileName, 200),
  };
  profile.signature = cvSignature(profile);
  if (!email && !profile.phone_key) problems.push("no email or phone in the CV");
  if (!jobs.length) problems.push("no jobs with readable dates");
  return { profile, dropped, problems, ok: nameOk };
}

const rank = (l) => ({ basic: 1, professional: 2, fluent: 3, native: 4 })[l] || 0;

function unionMonths(ranges) {
  const set = new Set();
  for (const [s, e] of ranges) for (let i = monthIndex(s); i < monthIndex(e); i++) set.add(i);
  return set.size;
}

// months of experience per skill = months covered by jobs that used it (overlaps counted once)
function computeSkillMonths(jobs) {
  const out = {};
  const all = new Set(jobs.flatMap((j) => j.skills));
  for (const s of all) out[s] = unionMonths(jobs.filter((j) => j.skills.includes(s)).map((j) => [j.start, j.end_used]));
  return out;
}

// Two CVs with the same jobs (company + start month) are the same CV, whatever the format.
function cvSignature(p) {
  const jobs = (p.jobs || []).map((j) => `${normText(j.company).trim()}@${j.start}`).sort().join("|");
  return hashText(`${p.name_key}|${jobs}`);
}

// Gemini request body (generateContent) for a CV given as text, or as a file (scan/image -> OCR).
function geminiProfileRequest({ text = null, fileBase64 = null, mime = null }) {
  const parts = [{ text: PROFILE_PROMPT }];
  if (text) parts.push({ text: "CV text:\n<<<\n" + String(text).slice(0, 30000) + "\n>>>" });
  if (fileBase64) parts.push({ inline_data: { mime_type: mime, data: fileBase64 } });
  return {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: PROFILE_SCHEMA },
  };
}

const OCR_PROMPT = "This is a scanned CV. Write out all of its text exactly as printed, line by line, in reading order. Do not summarise, fix or add anything. If you cannot read it, answer exactly: UNREADABLE";

function geminiOcrRequest(fileBase64, mime) {
  return {
    contents: [{ role: "user", parts: [{ text: OCR_PROMPT }, { inline_data: { mime_type: mime, data: fileBase64 } }] }],
    generationConfig: { temperature: 0 },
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
const pick = (n) => { try { return $(n).first().json; } catch (e) { return null; } };
const scan = pick('Check the scan text (Code in JavaScript)');
const base = scan && scan.route === 'facts' ? scan : $('Check the text (Code in JavaScript)').first().json;
const f = $('Read the file (Code in JavaScript)').first().json;
let raw;
try { raw = geminiJson($input.first().json); }
catch (e) { return [{ json: { ok: false, status: 'failed', problem: 'The AI answer could not be used: ' + e.message, file_id: base.file_id } }]; }
const v = validateProfile(raw, base.text, { fallbackDate: f.received_at, fileName: f.file_name });
if (!v.ok) return [{ json: { ok: false, status: 'unreadable', problem: 'Could not find who this CV belongs to: ' + v.problems.join('; '), file_id: base.file_id } }];
const notes = [...v.problems];
if (v.dropped.length) notes.push('ignored because not written in the CV: ' + v.dropped.join(', '));
const payload = { file_id: base.file_id, file_name: f.file_name, received_at: f.received_at, read_by_ocr: base.read_method === 'ocr',
  read_method: base.read_method, text: base.text, profile: v.profile, problem: notes.join('; ') };
return [{ json: { ok: true, sql: sqlIngest(payload), dropped: v.dropped } }];
