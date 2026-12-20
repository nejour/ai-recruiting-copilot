// n8n Code node: "Search + score (Code in JavaScript)" (workflow AA-RC-4 Ask the CV Bank)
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


// ===== from lib/search.mjs (tested in tests/) =====
// Plain-English question -> requirements -> scored candidates.
// The AI only turns the question into requirements. Matching, years, scores and
// the 2-line reasons are computed here from stored CV facts, so every answer can
// be traced to a CV and the bot can never invent a person.


// ---------------------------------------------------------------- parsing
const ASK_PROMPT = `You turn a recruiter's question about candidates into a list of requirements (JSON).
- One item per requirement. "term" = the words from the question, copied exactly (e.g. "GHL", "Salesforce CPQ", "Arabic").
- kind: "skill" (a tool, software, platform or job skill such as "executive assistant" or "customer success"), "language" (a spoken language), "place" (country/city/region), "total_experience" (years of work overall), "other".
- min_years: a number only if the question gives years for that item ("3+ years of GHL" -> 3; "10+ years" -> 10). Otherwise 0.
- level for languages: "native", "fluent" or "any". "speaks Arabic" -> "any".
- must: false only if the question says it is optional (nice to have, bonus, ideally, preferably). Otherwise true.
- Words that only name the kind of person ("developers", "people", "candidates", "someone", "media buyers") are NOT requirements, unless they name a skill.
- Never add a requirement that is not in the question.`;

const ASK_SCHEMA = {
  type: "OBJECT",
  properties: {
    requirements: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          term: { type: "STRING" },
          kind: { type: "STRING", enum: ["skill", "language", "place", "total_experience", "other"] },
          min_years: { type: "NUMBER" },
          level: { type: "STRING", enum: ["native", "fluent", "any"] },
          must: { type: "BOOLEAN" },
        },
        required: ["term", "kind", "min_years", "must"],
      },
    },
  },
  required: ["requirements"],
};

function geminiAskRequest(question) {
  return {
    contents: [{ role: "user", parts: [{ text: ASK_PROMPT + "\n\nQuestion: " + String(question).slice(0, 600) }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: ASK_SCHEMA },
  };
}

const COMMON = new Set(("a an the and or with who whom has have having had is are be been worked work working works experience experienced experiences " +
  "years year yrs yr of in on at as for to from by any anyone someone somebody everyone people person persons candidate candidates developer developers " +
  "dev devs engineer engineers specialist specialists expert experts buyer buyers manager managers assistant assistants list find show give me us our " +
  "that also both plus least more than over above or more minimum min do does did know knows knowing use uses using used run runs running ran " +
  "can could should would good strong solid real hands hand background skills skill knowledge speak speaks speaking spoken fluent native language " +
  "languages based located living live lives clients client set up setup done do please need want looking look all every top best which what " +
  "who's whos whose with? job jobs role roles media people? ideally preferably bonus nice").split(/\s+/));

const COUNTRIES = ["Lebanon", "Egypt", "Jordan", "Morocco", "Philippines", "Mexico", "Colombia", "Argentina", "Peru", "Chile", "Brazil", "Pakistan",
  "India", "Kenya", "South Africa", "Poland", "Romania", "Ghana", "Nigeria", "Ukraine", "Tunisia", "United Arab Emirates", "Saudi Arabia", "Turkey"];
const REGIONS = {
  "latam": ["Mexico", "Colombia", "Argentina", "Peru", "Chile", "Brazil"], "latin america": ["Mexico", "Colombia", "Argentina", "Peru", "Chile", "Brazil"],
  "middle east": ["Lebanon", "Egypt", "Jordan", "United Arab Emirates", "Saudi Arabia"], "mena": ["Lebanon", "Egypt", "Jordan", "Morocco", "Tunisia"],
  "africa": ["Kenya", "South Africa", "Ghana", "Nigeria", "Egypt", "Morocco"], "europe": ["Poland", "Romania", "Ukraine"],
  "asia": ["Philippines", "India", "Pakistan"],
};
function canonicalPlace(term) {
  const t = normText(term).trim();
  if (REGIONS[t]) return REGIONS[t];
  const c = COUNTRIES.find((x) => normText(x).trim() === t || (t === "the philippines" && x === "Philippines") || (t === "uae" && x === "United Arab Emirates"));
  return c ? [c] : null;
}

// One requirement from (term, kind, years, level, must). Code decides the meaning, not the AI.
function makeRequirement({ term, kind, min_years = 0, level = "any", must = true }) {
  const t = cleanText(term, 80);
  if (!t) return null;
  const yrs = Math.max(0, Math.min(40, Number(min_years) || 0));
  const lang = canonicalLanguage(t);
  if (lang && kind !== "skill") return { type: "language", language: lang, min_level: level === "native" ? "native" : level === "fluent" ? "fluent" : "professional", must: !!must, term: t };
  const place = kind === "place" ? canonicalPlace(t) : null;
  if (place) return { type: "place", countries: place, must: !!must, term: t };
  if (kind === "total_experience") return yrs ? { type: "total_years", min_years: yrs, must: !!must, term: t } : null;
  // "Zapier or Make", "Zendesk/Freshdesk": any one of them is enough
  const alts = t.split(/\s+or\s+|\s*\/\s*|,\s*/i).map((x) => canonicalSkill(x.trim())).filter(Boolean);
  if (alts.length >= 2) return { type: "skill_any", skills: [...new Set(alts)], min_years: yrs, must: !!must, term: t };
  const words = normText(t).trim().split(" ").filter((w) => !COMMON.has(w));
  const skill = canonicalSkill(t) || (words.length ? canonicalSkill(words.join(" ")) : null);
  if (skill) return { type: "skill", skill, min_years: yrs, must: !!must, term: t };
  if (!words.length) return null; // "developers", "people"... not a requirement
  return { type: "keyword", phrase: words.join(" "), min_years: 0, must: !!must, term: t, years_ignored: yrs > 0 };
}

function validateAiQuery(raw) {
  const list = (raw && Array.isArray(raw.requirements)) ? raw.requirements : null;
  if (!list) throw new Error("AI answer has no requirements list");
  return mergeRequirements(list.map(makeRequirement).filter(Boolean));
}

function mergeRequirements(reqs) {
  const out = [];
  for (const r of reqs) {
    const key = r.type + ":" + (r.skill || (r.skills || []).join("|") || r.language || r.phrase || (r.countries || []).join(",") || r.min_years);
    const prev = out.find((x) => x._k === key);
    if (prev) { prev.min_years = Math.max(prev.min_years || 0, r.min_years || 0); prev.must = prev.must || r.must; }
    else out.push({ ...r, _k: key });
  }
  return out.map(({ _k, ...r }) => r);
}

// The AI's reading if it is usable, otherwise the backup parser. Never an empty search by accident.
function understandQuestion(geminiResponse, question) {
  try {
    const reqs = validateAiQuery(geminiJson(geminiResponse));
    if (reqs.length) return { reqs, how: "AI" };
    const rules = parseQuestionRules(question);
    return { reqs: rules, how: rules.length ? "backup rules (the AI found no requirement)" : "AI" };
  } catch (e) {
    return { reqs: parseQuestionRules(question), how: "backup rules (AI unavailable: " + e.message + ")" };
  }
}

// Backup parser with no AI (used if Gemini is down, and by the offline tests).
const SKILL_ALIASES = Object.entries(SKILLS).flatMap(([n, a]) => [n, ...a].map((x) => [normText(x).trim(), n])).sort((x, y) => y[0].length - x[0].length);
function parseQuestionRules(question) {
  const words = normText(question).trim().split(" ");
  const reqs = [];
  const used = new Array(words.length).fill(false);
  const optional = (i) => words.slice(Math.max(0, i - 4), i).some((w) => ["nice", "bonus", "ideally", "preferably", "optional", "plus"].includes(w));
  // skills (longest spelling first), with the word after it checked: "salesforce cpq" is not "salesforce"
  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    for (const [alias, name] of SKILL_ALIASES) {
      const aw = alias.split(" ");
      if (words.slice(i, i + aw.length).join(" ") !== alias) continue;
      if (alias === "make" || alias === "ts" || alias === "js") continue;
      const next = words[i + aw.length];
      const r = next && !COMMON.has(next) && !SKILL_ALIASES.some(([a]) => a.split(" ")[0] === next) && !canonicalLanguage(next) && !/^\d/.test(next)
        ? { type: "keyword", phrase: alias + " " + next, min_years: 0, must: !optional(i), term: alias + " " + next, at: i, end: i + aw.length + 1 }
        : { type: "skill", skill: name, min_years: 0, must: !optional(i), term: alias, at: i, end: i + aw.length };
      for (let k = i; k < r.end; k++) used[k] = true;
      reqs.push(r);
      break;
    }
  }
  // languages
  words.forEach((w, i) => {
    const l = canonicalLanguage(w);
    if (!l || used[i]) return;
    const near = words.slice(Math.max(0, i - 3), i + 2);
    const level = near.includes("native") ? "native" : near.includes("fluent") ? "fluent" : "professional";
    reqs.push({ type: "language", language: l, min_level: level, must: !optional(i), term: w, at: i });
    used[i] = true;
  });
  // places
  const qn = normText(question);
  for (const k of [...Object.keys(REGIONS), ...COUNTRIES.map((c) => normText(c).trim())]) {
    if (qn.includes(` ${k} `)) { const pl = canonicalPlace(k); if (pl) reqs.push({ type: "place", countries: pl, must: true, term: k, at: words.indexOf(k.split(" ")[0]) }); }
  }
  // years: "3+ years of X", "at least 4 years of X", "X 3 years or more", "10+ years of experience"
  words.forEach((w, i) => {
    const m = w.match(/^(\d{1,2})\+?$/);
    if (!m || !/^(years?|yrs?)$/.test(words[i + 1] || "")) return;
    const n = Number(m[1]);
    const skillReqs = reqs.filter((r) => r.type === "skill");
    const after = skillReqs.filter((r) => r.at > i).sort((a, b) => a.at - b.at)[0];
    const before = skillReqs.filter((r) => r.at < i).sort((a, b) => b.at - a.at)[0];
    const target = after && after.at - i <= 8 ? after : before && i - before.at <= 6 ? before : after || null;
    if (target) target.min_years = Math.max(target.min_years, n);
    else reqs.push({ type: "total_years", min_years: n, must: true, term: `${n}+ years`, at: i });
  });
  return mergeRequirements(reqs.map(({ at, end, ...r }) => r));
}

function describeQuery(reqs) {
  return reqs.map((r) => {
    const opt = r.must ? "" : " (nice to have)";
    if (r.type === "skill") return `${r.skill}${r.min_years ? ` ≥ ${r.min_years} yrs` : ""}${opt}`;
    if (r.type === "skill_any") return `${r.skills.join(" or ")}${r.min_years ? ` ≥ ${r.min_years} yrs` : ""}${opt}`;
    if (r.type === "language") return `${r.min_level === "professional" ? "speaks " : r.min_level + " "}${r.language}${opt}`;
    if (r.type === "place") return `based in ${r.countries.join(" / ")}${opt}`;
    if (r.type === "total_years") return `${r.min_years}+ years of work overall${opt}`;
    return `"${r.phrase}" written in the CV${opt}`;
  }).join(" · ");
}

// ---------------------------------------------------------------- matching
const yrs = (months) => Math.round((months / 12) * 10) / 10;
const fmtYears = (months) => `${yrs(months)} yr${yrs(months) === 1 ? "" : "s"}`;
const shortYm = (ym) => (ym === "present" ? "now" : ym.slice(0, 4));

function jobsWith(c, skill) {
  return (c.profile.jobs || []).filter((j) => (j.skills || []).includes(skill));
}

// One requirement against one candidate -> { m: 0..1, fact, gap }
function checkRequirement(r, c) {
  const p = c.profile;
  if (r.type === "skill") {
    const months = (p.skill_months || {})[r.skill] || 0;
    const listed = (p.skills || []).includes(r.skill);
    const js = jobsWith(c, r.skill);
    const where = js.length ? ` (since ${shortYm(js[js.length - 1].start)}, latest at ${js[0].company})` : "";
    if (!months && !listed) return { m: 0, gap: `no ${r.skill} in CV` };
    if (!r.min_years) return { m: 1, fact: months ? `${r.skill} ${fmtYears(months)}${where}` : `${r.skill} (listed in skills)`, months };
    if (months >= r.min_years * 12) return { m: 1, fact: `${r.skill} ${fmtYears(months)}${where}`, months, extra: months / (r.min_years * 12) - 1 };
    if (months > 0) return { m: Math.min(0.8, months / (r.min_years * 12)), fact: `${r.skill} ${fmtYears(months)}${where}`, gap: `${r.skill} ${fmtYears(months)}, needs ${r.min_years}`, months };
    return { m: 0.3, fact: `${r.skill} listed`, gap: `${r.skill} listed, but no job with dates shows it` };
  }
  if (r.type === "skill_any") {
    const tries = r.skills.map((s) => checkRequirement({ ...r, type: "skill", skill: s }, c)).sort((a, b) => b.m - a.m || (b.months || 0) - (a.months || 0));
    const best = tries[0];
    return best.m > 0 ? best : { m: 0, gap: `none of ${r.skills.join(" / ")}` };
  }
  if (r.type === "language") {
    const l = (p.languages || []).find((x) => x.name === r.language);
    if (!l) return { m: 0, gap: `no ${r.language}` };
    const have = LEVEL_RANK[l.level] || 0, need = LEVEL_RANK[r.min_level] || 2;
    if (have >= need) return { m: 1, fact: `${r.language}: ${l.as_written || LEVEL_WORDS[l.level]}` };
    if (l.level === "basic") return { m: 0, gap: `${r.language} only basic` };
    return { m: 0.5, fact: `${r.language}: ${l.as_written || LEVEL_WORDS[l.level]}`, gap: `${r.language} ${LEVEL_WORDS[l.level]}, wanted ${r.min_level}` };
  }
  if (r.type === "keyword") {
    return textHasPhrase(c.text, r.phrase) ? { m: 1, fact: `CV mentions "${r.phrase}"` } : { m: 0, gap: `"${r.phrase}" not in CV` };
  }
  if (r.type === "place") {
    const ok = r.countries.some((k) => normText(p.country).trim() === normText(k).trim());
    return ok ? { m: 1, fact: `${p.city ? p.city + ", " : ""}${p.country}` } : { m: 0, gap: `based in ${p.country || "unknown"}` };
  }
  if (r.type === "total_years") {
    const t = p.total_months || 0;
    if (t >= r.min_years * 12) return { m: 1, fact: `${fmtYears(t)} of work`, months: t };
    return t ? { m: Math.min(0.8, t / (r.min_years * 12)), fact: `${fmtYears(t)} of work`, gap: `${fmtYears(t)} of work, needs ${r.min_years}` } : { m: 0, gap: "no dated jobs" };
  }
  return { m: 0, gap: "unknown requirement" };
}

// score 0-100: 75 for the must-haves, 15 for nice-to-haves, 10 for experience beyond the minimum
function scoreCandidate(reqs, c) {
  const checks = reqs.map((r) => ({ r, ...checkRequirement(r, c) }));
  const musts = checks.filter((x) => x.r.must), nice = checks.filter((x) => !x.r.must);
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x.m, 0) / a.length : null);
  const mAvg = avg(musts) ?? 1, nAvg = avg(nice);
  const depthParts = checks.filter((x) => x.r.must && x.m === 1 && x.extra !== undefined).map((x) => Math.min(1, x.extra));
  // experience backed by dated jobs counts; a skill only listed in a "Skills" section adds no depth
  const depthMonths = checks.filter((x) => (x.r.type === "skill" || x.r.type === "skill_any") && x.m > 0).map((x) => Math.min(1, (x.months || 0) / 96));
  const depth = depthParts.length ? avg(depthParts.map((m) => ({ m }))) : depthMonths.length ? avg(depthMonths.map((m) => ({ m }))) : 0.5;
  const score = Math.round(75 * mAvg + 15 * (nAvg === null ? mAvg : nAvg) + 10 * depth);
  const excluded = musts.some((x) => x.m === 0);
  const strong = !excluded && musts.every((x) => x.m === 1);
  return { score: excluded ? 0 : score, label: excluded ? "no" : strong ? "strong" : "close", checks };
}

function money(c) {
  const p = c.profile, bits = [];
  if (p.city || p.country) bits.push([p.city, p.country].filter(Boolean).join(", "));
  if (p.rate) bits.push(`$${p.rate}/hr`);
  if (p.availability) bits.push(p.availability);
  return bits.join(" · ");
}

function reasonLines(result, c, { budgetMax = null } = {}) {
  const musts = result.checks.filter((x) => x.r.must), nice = result.checks.filter((x) => !x.r.must);
  const l1 = musts.map((x) => (x.m === 1 ? "✓ " : "~ ") + (x.fact || x.gap)).join(" · ") || "Matches the request";
  const parts = [];
  const gaps = musts.filter((x) => x.m < 1).map((x) => x.gap);
  if (gaps.length) parts.push("Short on: " + gaps.join(", "));
  const niceHave = nice.filter((x) => x.m >= 1).map((x) => x.fact.split(" (")[0]);
  const niceNone = nice.filter((x) => x.m === 0).map((x) => (x.r.skill || (x.r.skills || []).join("/") || x.r.language || x.r.phrase));
  const nicePart = nice.filter((x) => x.m > 0 && x.m < 1).map((x) => x.gap);
  if (niceHave.length) parts.push("Bonus: " + niceHave.join(", "));
  if (nicePart.length) parts.push(nicePart.join(", "));
  if (niceNone.length && parts.length < 3) parts.push("No " + niceNone.join(", "));
  const m = money(c);
  if (m) parts.push(m + (budgetMax && c.profile.rate && c.profile.rate > budgetMax ? " ⚠ above budget" : ""));
  return [truncate(l1, 170), truncate(parts.join(" · "), 170)];
}
const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function cvLabel(c) {
  const d = c.cv_date || (c.profile && c.profile.cv_date);
  const when = d ? ` (CV dated ${monthName(d)})` : c.received_at ? ` (received ${String(c.received_at).slice(0, 10)})` : "";
  return `${c.cv_file}${when}${c.read_by_ocr ? " · read from a scan" : ""}`;
}
function monthName(ym) {
  const [y, m] = String(ym).split("-");
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1] + " " + y;
}

// candidates: [{ candidate_id, full_name, cv_file, cv_date, received_at, read_by_ocr, profile, text }]
// mode "ask": strong matches only (close ones shown apart). mode "shortlist": fill to 5 with close matches.
function search(reqs, candidates, { mode = "ask", limit = 5, budgetMax = null } = {}) {
  if (!reqs.length) return { matches: [], close: [], no_match: true, message: "I couldn't find any requirement in that question. Try e.g. “who has 3+ years of GoHighLevel and speaks Arabic?”", understood: "" };
  const scored = candidates.map((c) => ({ c, ...scoreCandidate(reqs, c) }))
    .filter((x) => x.label !== "no")
    .sort((a, b) => b.score - a.score || (b.c.cv_date || "").localeCompare(a.c.cv_date || "") || a.c.full_name.localeCompare(b.c.full_name));
  const toOut = (x, i) => {
    const [r1, r2] = reasonLines(x, x.c, { budgetMax });
    return { rank: i + 1, candidate_id: x.c.candidate_id, version_id: x.c.version_id, name: x.c.full_name, score: x.score, label: x.label, reason1: r1, reason2: r2, cv: cvLabel(x.c), cv_file: x.c.cv_file };
  };
  const strong = scored.filter((x) => x.label === "strong");
  const close = scored.filter((x) => x.label === "close");
  const understood = describeQuery(reqs);
  let matches, closeOut;
  if (mode === "shortlist") {
    matches = [...strong, ...close].slice(0, limit).map(toOut);
    closeOut = [];
  } else {
    matches = strong.slice(0, limit).map(toOut);
    closeOut = close.slice(0, 3).map((x, i) => toOut(x, i));
  }
  const no_match = strong.length === 0 && (mode === "ask" || close.length === 0);
  let message;
  if (no_match) message = "No good match in the CV bank. " + closestHint(reqs, candidates);
  else if (mode === "ask") message = `${strong.length} ${strong.length === 1 ? "person matches" : "people match"}${strong.length > limit ? `, here are the top ${limit}` : ""}.`;
  else message = strong.length >= limit ? `Top ${limit} strong matches.` : `${strong.length} strong match${strong.length === 1 ? "" : "es"}${matches.length > strong.length ? `, plus ${matches.length - strong.length} close match${matches.length - strong.length === 1 ? "" : "es"} (marked)` : ""}.`;
  return { matches, close: closeOut, no_match, message, understood, total_strong: strong.length };
}

// Why nobody matched, in one sentence, from real data (never a made-up person).
function closestHint(reqs, candidates) {
  const hints = [];
  for (const r of reqs.filter((x) => x.must)) {
    const have = candidates.map((c) => ({ c, ...checkRequirement({ ...r, min_years: 0 }, c) })).filter((x) => x.m > 0);
    if (!have.length) {
      hints.push(r.type === "keyword" ? `No CV mentions "${r.phrase}".` : r.type === "skill" ? `No CV mentions ${r.skill}.` : r.type === "skill_any" ? `No CV mentions ${r.skills.join(" or ")}.` : r.type === "language" ? `Nobody lists ${r.language}.` : `Nobody is based in ${(r.countries || []).join("/")}.`);
    } else if (r.type === "skill" && r.min_years) {
      const best = candidates.map((c) => ({ c, m: (c.profile.skill_months || {})[r.skill] || 0 })).sort((a, b) => b.m - a.m)[0];
      if (best && best.m < r.min_years * 12) hints.push(`The most ${r.skill} experience in the CV bank is ${fmtYears(best.m)} (${best.c.full_name}).`);
    }
  }
  return hints.join(" ") || "Some people meet part of it, but nobody meets every must-have.";
}


// ===== from lib/jd.mjs (tested in tests/) =====
// Client call transcript -> job description.
// Gemini drafts the JD as JSON. Every requirement must carry a quote from the
// call; code checks the quote is really in the transcript, so the recruiter sees
// in Slack which requirements came from the client and which could not be found.


const JD_PROMPT = `You are a recruiter at a remote-staffing agency. Turn this client call transcript into a job description (JSON).
Rules:
- Use only what the client said. Do not invent duties, tools, pay or benefits.
- If the client changes their mind, use their FINAL answer (e.g. "two years... actually three" -> 3).
- If the client says NOT to screen for something, put it in "not_required", never in must_haves or nice_to_haves.
- must_haves: things the client said are required. nice_to_haves: "nice to have", "bonus", "plus", "would help".
- Each requirement: "text" (short, for the JD), "term" (the skill/language/tool name only, e.g. "GoHighLevel", "Arabic", "Zendesk"),
  "kind" (skill | language | other), "min_years" (number, 0 if not given), "level" (native | fluent | any; languages only),
  "quote" (the client's exact words from the transcript that support it, 3-25 words, copied exactly).
- Things that are not candidate requirements (hours, budget, start date) go in their own fields, not in requirements.
- responsibilities: 4-6 short bullets in plain English.`;

const REQ = {
  type: "OBJECT",
  properties: {
    text: { type: "STRING" }, term: { type: "STRING" }, kind: { type: "STRING", enum: ["skill", "language", "other"] },
    min_years: { type: "NUMBER" }, level: { type: "STRING", enum: ["native", "fluent", "any"] }, quote: { type: "STRING" },
  },
  required: ["text", "term", "kind", "min_years", "quote"],
};
const JD_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" }, client_company: { type: "STRING" }, client_contact: { type: "STRING" }, client_email: { type: "STRING" },
    summary: { type: "STRING" }, responsibilities: { type: "ARRAY", items: { type: "STRING" } },
    must_haves: { type: "ARRAY", items: REQ }, nice_to_haves: { type: "ARRAY", items: REQ },
    not_required: { type: "ARRAY", items: { type: "STRING" } },
    hours: { type: "STRING" }, employment: { type: "STRING" }, pay: { type: "STRING" }, start_date: { type: "STRING" },
    budget_max_usd_per_hour: { type: "NUMBER" },
  },
  required: ["title", "client_company", "summary", "responsibilities", "must_haves", "nice_to_haves", "hours", "pay"],
};

function geminiJdRequest(transcript) {
  return {
    contents: [{ role: "user", parts: [{ text: JD_PROMPT + "\n\nTranscript:\n<<<\n" + String(transcript).slice(0, 40000) + "\n>>>" }] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: JD_SCHEMA },
  };
}

// Is the quote really in the transcript? Words are compared after cleaning, and
// at least 85% of the quote's words must appear in order within a short window.
function quoteFound(quote, transcript) {
  const q = normText(quote).trim().split(" ").filter(Boolean);
  if (q.length < 2) return false;
  const t = normText(transcript).trim().split(" ");
  if (normText(transcript).includes(" " + q.join(" ") + " ")) return true;
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== q[0] && t[i] !== q[1]) continue;
    let k = 0, j = i;
    const end = Math.min(t.length, i + Math.ceil(q.length * 1.6) + 3);
    for (; j < end && k < q.length; j++) if (t[j] === q[k]) k++;
    if (k / q.length >= 0.85) return true;
  }
  return false;
}

function transcriptMeta(fileName, transcript) {
  const email = (String(transcript).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [])[0] || null;
  return { transcript_hash: hashText(normText(transcript)), client_email_in_text: email ? email.toLowerCase() : null, file_name: cleanText(fileName, 200) };
}

// raw: Gemini JSON. Returns the checked JD, its search requirements and warnings.
function validateJd(raw, transcript) {
  const r = raw && typeof raw === "object" ? raw : {};
  const warnings = [];
  const title = cleanText(r.title, 120);
  if (!title) throw new Error("The AI did not return a job title");
  const check = (list, must) => (Array.isArray(list) ? list : []).map((x) => {
    const found = quoteFound(x.quote, transcript);
    if (!found) warnings.push(`“${cleanText(x.text, 120)}” — I couldn't find this in the call notes. Check it before approving.`);
    const req = makeRequirement({ term: x.term, kind: x.kind === "language" ? "language" : x.kind === "skill" ? "skill" : "other", min_years: x.min_years, level: x.level || "any", must });
    return { text: cleanText(x.text, 200), quote: cleanText(x.quote, 300), quote_found: found, req };
  }).filter((x) => x.text);
  const must = check(r.must_haves, true), nice = check(r.nice_to_haves, false);
  // Every CV in the bank is written in English, and "fluent" vs "B2" on a CV says little: English is
  // scored as a bonus (never filters anyone out) and checked properly at interview.
  const searchable = [...must, ...nice].filter((x) => x.req && x.quote_found)
    .map((x) => (x.req.type === "language" && x.req.language === "English" ? { ...x.req, must: false } : x.req));
  let email = cleanText(r.client_email, 200);
  const inText = transcriptMeta("", transcript).client_email_in_text;
  if (email && !String(transcript).toLowerCase().includes(email.toLowerCase())) { warnings.push(`Client email ${email} is not in the call notes; using ${inText || "none"}.`); email = inText; }
  if (!email) email = inText;
  if (!email) warnings.push("No client email in the call notes: the JD can't be emailed to the client until you add one in the portal.");
  const budget = Number(r.budget_max_usd_per_hour);
  const jd = {
    title, client_company: cleanText(r.client_company, 120), client_contact: cleanText(r.client_contact, 120), client_email: email ? email.toLowerCase() : null,
    summary: cleanText(r.summary, 700), responsibilities: (r.responsibilities || []).map((x) => cleanText(x, 200)).filter(Boolean).slice(0, 7),
    must_haves: must, nice_to_haves: nice, not_required: (r.not_required || []).map((x) => cleanText(x, 160)).filter(Boolean),
    hours: cleanText(r.hours, 200), employment: cleanText(r.employment, 120), pay: cleanText(r.pay, 120), start_date: cleanText(r.start_date, 80),
    budget_max: Number.isFinite(budget) && budget > 0 ? budget : null,
  };
  return { jd, requirements: searchable, warnings, understood: describeQuery(searchable) };
}

function roleSlug(jd) {
  return (String(jd.client_company || "") + "-" + String(jd.title || "")).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

// ---------- the JD as text (Slack, portal, email) ----------
function jdMarkdown(jd) {
  const li = (a) => a.map((x) => "• " + (typeof x === "string" ? x : x.text)).join("\n");
  return [
    `*${jd.title}* — ${jd.client_company || "Client"} (remote${jd.employment ? ", " + jd.employment : ""})`,
    jd.summary,
    `*What you'll do*\n${li(jd.responsibilities)}`,
    `*Must have*\n${li(jd.must_haves)}`,
    jd.nice_to_haves.length ? `*Nice to have*\n${li(jd.nice_to_haves)}` : null,
    `*Hours:* ${jd.hours || "—"}\n*Pay:* ${jd.pay || "—"}${jd.start_date ? `\n*Start:* ${jd.start_date}` : ""}`,
  ].filter(Boolean).join("\n\n");
}

function jdHtml(jd) {
  const e = escapeHtml;
  const li = (a) => "<ul>" + a.map((x) => `<li>${e(typeof x === "string" ? x : x.text)}</li>`).join("") + "</ul>";
  return `<h2 style="margin:0 0 4px">${e(jd.title)}</h2><p style="color:#555;margin:0 0 12px">${e(jd.client_company || "")} · Remote${jd.employment ? " · " + e(jd.employment) : ""}</p>
<p>${e(jd.summary)}</p><h3>What you'll do</h3>${li(jd.responsibilities)}<h3>Must have</h3>${li(jd.must_haves)}
${jd.nice_to_haves.length ? `<h3>Nice to have</h3>${li(jd.nice_to_haves)}` : ""}
<p><b>Hours:</b> ${e(jd.hours || "—")}<br><b>Pay:</b> ${e(jd.pay || "—")}${jd.start_date ? `<br><b>Start:</b> ${e(jd.start_date)}` : ""}</p>`;
}

function clientJdEmail(jd, settings) {
  const first = String(jd.client_contact || "").split(" ")[0] || "there";
  return {
    subject: `Job description for your review: ${jd.title}`,
    html: `<div style="font:15px/1.55 Arial,sans-serif;color:#1d2433;max-width:640px">
<p>Hi ${escapeHtml(first)},</p><p>Thanks for the call. Here is the job description we'll use to find your ${escapeHtml(jd.title)}. If anything is off, just reply and we'll fix it.</p>
<div style="border:1px solid #e2e6ee;border-radius:8px;padding:16px 18px;margin:14px 0">${jdHtml(jd)}</div>
<p>We'll come back with a shortlist shortly.</p><p>Best,<br>${escapeHtml(settings.recruiter_name || "Your recruiter")}<br>${escapeHtml(settings.agency_name || "")}</p></div>`,
  };
}


// ===== from lib/slack.mjs (tested in tests/) =====
// Slack: messages with buttons (Block Kit), reading button clicks and slash
// commands, and checking that a request really came from Slack.


// ---------------------------------------------------------------- is it really Slack?
// SHA-256 + HMAC in plain JavaScript (n8n Code nodes can't load the crypto module).
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const utf8 = (s) => utf8Encode(s);
function sha256(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : utf8(bytes);
  const len = b.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(b); padded[len] = 0x80;
  const bits = len * 8, dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bits >>> 0); dv.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
  return out;
}
function hmacSha256Hex(key, message) {
  let k = utf8(key);
  if (k.length > 64) k = sha256(k);
  const pad = (x) => { const p = new Uint8Array(64); for (let i = 0; i < 64; i++) p[i] = (k[i] || 0) ^ x; return p; };
  const m = utf8(message);
  const inner = new Uint8Array(64 + m.length); inner.set(pad(0x36)); inner.set(m, 64);
  const ih = sha256(inner);
  const outer = new Uint8Array(96); outer.set(pad(0x5c)); outer.set(ih, 64);
  return Array.from(sha256(outer)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Slack signs every request: v0=HMAC(signing secret, "v0:<timestamp>:<raw body>").
function verifySlack({ rawBody, timestamp, signature, signingSecret, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!signingSecret) return { ok: false, why: "Slack signing secret is not set" };
  if (!rawBody || !timestamp || !signature) return { ok: false, why: "request is not signed" };
  if (Math.abs(nowSec - Number(timestamp)) > 300) return { ok: false, why: "request is older than 5 minutes (replay)" };
  const expected = "v0=" + hmacSha256Hex(signingSecret, `v0:${timestamp}:${rawBody}`);
  let diff = expected.length ^ String(signature).length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ String(signature).charCodeAt(i);
  return diff === 0 ? { ok: true } : { ok: false, why: "signature does not match" };
}

function isRecruiter(userId, allowedCsv) {
  const list = String(allowedCsv || "").split(/[\s,]+/).filter(Boolean);
  return !list.length || list.includes(userId);
}

// ---------------------------------------------------------------- reading what Slack sends
function parseForm(raw) {
  const out = {};
  for (const part of String(raw || "").split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, " "));
    out[k] = decodeURIComponent((i < 0 ? "" : part.slice(i + 1)).replace(/\+/g, " "));
  }
  return out;
}

function parseAction(form) {
  let p;
  try { p = typeof form.payload === "string" ? JSON.parse(form.payload) : form.payload; } catch (e) { p = null; }
  if (!p || p.type !== "block_actions" || !Array.isArray(p.actions) || !p.actions[0]) return { ok: false, why: "not a button click" };
  const a = p.actions[0];
  const [id, token] = String(a.value || "").split("|");
  return {
    ok: true, action: a.action_id, id, token,
    user_id: p.user && p.user.id, user_name: (p.user && (p.user.username || p.user.name)) || "someone",
    team_id: (p.team && p.team.id) || null, channel: (p.channel && p.channel.id) || (p.container && p.container.channel_id),
    ts: (p.message && p.message.ts) || (p.container && p.container.message_ts), response_url: p.response_url,
  };
}

function parseSlash(form) {
  return {
    text: String(form.text || "").trim(), user_id: form.user_id, user_name: form.user_name, channel: form.channel_id,
    response_url: form.response_url, command: form.command, team_id: form.team_id,
  };
}

// ---------------------------------------------------------------- messages
const section = (text) => ({ type: "section", text: { type: "mrkdwn", text: String(text).slice(0, 2990) } });
const context = (text) => ({ type: "context", elements: [{ type: "mrkdwn", text: String(text).slice(0, 2990) }] });
const btn = (text, action_id, value, style, extra = {}) => ({ type: "button", text: { type: "plain_text", text, emoji: true }, action_id, value, ...(style ? { style } : {}), ...extra });

function chunks(md) {
  const out = []; let cur = "";
  for (const para of md.split("\n\n")) {
    if ((cur + "\n\n" + para).length > 2800) { out.push(cur); cur = para; } else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) out.push(cur);
  return out;
}

function jdBlocks(role, { decided = null, portalUrl = "" } = {}) {
  const jd = role.jd;
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `📝 Job description: ${jd.title}`.slice(0, 150) } },
    context(`From call notes *${role.transcript_file || "pasted text"}* · Client: *${jd.client_company || "?"}* · JD goes to ${jd.client_email || "no email found"} after approval`),
    ...chunks(jdMarkdown(jd)).map(section),
  ];
  const warnings = role.warnings || [];
  if (warnings.length) blocks.push(section("⚠️ *Check before approving*\n" + warnings.map((w) => "• " + w).join("\n")));
  if ((jd.not_required || []).length) blocks.push(context("Client said NOT to screen for: " + jd.not_required.join("; ")));
  blocks.push(context(`🔎 After approval I'll shortlist people with: ${role.understood || "—"}`));
  if (decided) {
    blocks.push(section(decided.text));
  } else {
    blocks.push({
      type: "actions", block_id: "jd_actions",
      elements: [
        btn("✅ Approve & send to client", "jd_approve", `${role.id}|${role.approval_token}`, "primary"),
        btn("❌ Reject", "jd_reject", `${role.id}|${role.approval_token}`, "danger", {
          confirm: { title: { type: "plain_text", text: "Reject this JD?" }, text: { type: "mrkdwn", text: "Nothing is sent. You can paste improved call notes in the portal." }, confirm: { type: "plain_text", text: "Reject" }, deny: { type: "plain_text", text: "Cancel" } },
        }),
        ...(portalUrl ? [btn("✏️ Edit in portal", "open_portal", "x", null, { url: `${portalUrl.replace(/\/$/, "")}/#roles` })] : []),
      ],
    });
  }
  return blocks;
}

function itemText(it) {
  const tag = it.label === "close" ? "⚠️ close match" : "✅ strong match";
  return `*${it.rank}. ${it.name}* — *${it.score}/100* ${tag}\n${it.reason1}\n${it.reason2}\n📄 _${it.cv_label || it.cv}_`;
}

function shortlistBlocks(role, items, { message = "", understood = "", portalUrl = "" } = {}) {
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `⭐ Shortlist: ${role.title}`.slice(0, 150) } },
    context(`${role.client_company || ""} · searched for: ${understood || role.understood || "—"}`),
  ];
  if (!items.length) {
    blocks.push(section(`*No good match in the CV bank for this role.* ${message}\nNothing will be sent to anyone. Add CVs or loosen a must-have in the portal, then re-run.`));
    return blocks;
  }
  if (message) blocks.push(section(message));
  for (const it of items) {
    blocks.push(section(itemText(it)));
    if (it.status === "approved") blocks.push(context(`✅ Approved by <@${it.decided_by}> — added to GoHighLevel, outreach email 1 goes out within 2 minutes`));
    else if (it.status === "skipped") blocks.push(context(`⏭️ Skipped by <@${it.decided_by}>`));
    else blocks.push({ type: "actions", block_id: `cand_${it.id}`, elements: [
      btn("✉️ Approve outreach", "cand_approve", `${it.id}|${it.approval_token}`, "primary"),
      btn("Skip", "cand_skip", `${it.id}|${it.approval_token}`),
    ] });
    blocks.push({ type: "divider" });
  }
  blocks.push(context("Score = must-haves (75) + nice-to-haves (15) + extra experience (10). Every line comes from the CV named under it." + (portalUrl ? ` · <${portalUrl.replace(/\/$/, "")}/#roles|Open in portal>` : "")));
  return blocks;
}

function askBlocks(question, result, { unreadable = 0, portalUrl = "", askedBy = "" } = {}) {
  const blocks = [section(`${askedBy ? `<@${askedBy}> asked` : "You asked"}: *${question}*\n_I looked for: ${result.understood || "—"}_`)];
  if (result.no_match) blocks.push(section(`🚫 *${result.message}*\nI won't suggest anyone who doesn't meet every must-have.`));
  else {
    blocks.push(section(`*${result.message}*`));
    for (const it of result.matches) blocks.push(section(itemText({ ...it, cv_label: it.cv })));
  }
  if (result.close && result.close.length) blocks.push(context("Close, but not a match: " + result.close.map((c) => `${c.name} (${c.reason2.split(" · ")[0].replace(/^Short on: /, "short on ")})`).join("; ")));
  if (unreadable) blocks.push(context(`⚠️ ${unreadable} CV file(s) couldn't be read and are not searched. See the portal.`));
  return blocks;
}

function plainText(blocks) {
  return blocks.map((b) => (b.text && b.text.text) || (b.elements && b.elements.map((e) => e.text && (e.text.text || e.text)).filter((x) => typeof x === "string").join(" ")) || "").filter(Boolean).join("\n").slice(0, 2900);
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
const q = $('Read the question (Code in JavaScript)').first().json;
const s = $('Load settings (Execute a SQL query)').first().json;
const { reqs, how } = understandQuestion($('Gemini: understand the question (HTTP Request)').first().json, q.question);
const row = $input.first().json;
const r = search(reqs, row.candidates || [], { mode: 'ask' });
const slack = { response_type: 'in_channel', replace_original: false, text: r.message, blocks: askBlocks(q.question, r, { unreadable: row.unreadable, askedBy: q.user, portalUrl: s.portal_url }) };
const api = { ok: true, question: q.question, understood: r.understood, how, no_match: r.no_match, message: r.message,
  matches: r.matches.map((m) => ({ name: m.name, score: m.score, reason1: m.reason1, reason2: m.reason2, cv: m.cv })),
  close: r.close.map((m) => ({ name: m.name, score: m.score, reason2: m.reason2 })), unreadable: row.unreadable };
return [{ json: { from: q.from, response_url: q.response_url, slack, code: 200, body: api,
  sql: sqlLogAsk(q.from === 'slack' ? 'slack' : q.source, q.user, q.question, r.understood, api) } }];
