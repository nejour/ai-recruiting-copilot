// n8n Code node: "Check the text (Code in JavaScript)" (workflow AA-RC-1 CV Intake)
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



// ===== this step =====
const f = $('Read the file (Code in JavaScript)').first().json;
const reg = $('Register file (Execute a SQL query)').first().json;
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
  ocr_body: route === 'ocr' ? geminiOcrRequest(f.b64, f.kind === 'pdf' ? 'application/pdf' : f.mime) : null } }];
