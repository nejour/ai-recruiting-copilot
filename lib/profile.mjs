// CV -> candidate profile.
// Gemini reads the CV text and returns JSON (shape below). Code then checks every
// fact against the CV text before it is stored: a skill that is not written in
// the CV is dropped, years are computed by code from job dates (never by the AI),
// and the identity (email / phone / name) must appear in the text.

import { cleanText, hashText } from "./util.mjs";
import { SKILLS, canonicalSkill, canonicalLanguage, normalizeLevel, textMentionsSkill, skillsInText, normText } from "./taxonomy.mjs";

export const PROFILE_PROMPT = `You read one CV (resume) and return the facts in it as JSON.
Rules:
- Copy facts only. Never guess or add anything that is not written in the CV.
- Dates: write "YYYY-MM". If only a year is written, write "YYYY". For a current job ("Present", "now", "current", "today") write "present".
- For each job, "skills" lists only tools/skills written inside that job's own lines (title, bullets, "Tools:" line).
- "evidence" for a job: copy 1-3 lines of that job exactly as written in the CV.
- "cv_date": the date the CV says it was last updated (e.g. "Last updated: March 2025", "Rev. 2026-04"), as "YYYY-MM", or "" if none.
- Languages: copy the level words exactly as written (e.g. "C1", "Mother tongue", "Conversational").
- If the CV has no email or phone, leave it "".`;

export const PROFILE_SCHEMA = {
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
export function parseMonth(raw, { end = false } = {}) {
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
export const monthIndex = (ym) => { const [y, m] = ym.split("-").map(Number); return y * 12 + (m - 1); };
export const ymOf = (idx) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;

export function phoneKey(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-9) : null;
}
export function emailKey(e) {
  const s = String(e || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(s) ? s : null;
}
export function nameKey(n) {
  return normText(n).trim().split(" ").filter((w) => w.length > 1).join(" ") || null;
}

// The lines of one job in the CV text: from the line naming its company (next to its start year)
// to the next job or the next section. Used so a job's skills never depend on the AI listing them.
const SECTION = /^\s*(skills|skills & languages|languages|education|certifications?|tools|references|about me|summary)\b/i;
function jobBlocks(text, aiJobs) {
  const lines = String(text || "").split(/\r?\n/);
  const norm = lines.map((l) => normText(l));
  const year = (ym) => String(ym || "").slice(0, 4);
  const starts = aiJobs.map((j) => {
    const co = normText(j.company || "").trim();
    if (!co || !/^\d{4}/.test(j.start || "")) return -1;
    const hits = norm.map((l, i) => (l.includes(` ${co} `) ? i : -1)).filter((i) => i >= 0);
    const near = (i) => [i - 1, i, i + 1].some((k) => k >= 0 && k < lines.length && lines[k].includes(year(j.start)));
    return hits.find(near) ?? -1;
  });
  const cuts = [...new Set(starts.filter((i) => i >= 0))].sort((a, b) => a - b);
  return starts.map((i) => {
    if (i < 0) return "";
    const after = cuts.find((c) => c > i + 1);
    let end = after ?? lines.length;
    for (let k = i + 1; k < end; k++) if (SECTION.test(lines[k])) { end = k; break; }
    return lines.slice(i, end).join("\n");
  });
}

// "ALI RAZA" -> "Ali Raza", "YOUSSEF EL-MASRI" -> "Youssef El-Masri". Names already in mixed case are kept.
export function tidyName(n) {
  const s = String(n || "").trim();
  if (!s || s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

// raw: Gemini's JSON. text: the CV text it was given. fallbackDate: upload time.
// Returns { profile, dropped: [...facts removed because they are not in the CV], problems: [...] }
export function validateProfile(raw, text, { fallbackDate = new Date().toISOString(), fileName = "" } = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const dropped = [], problems = [];
  const nt = normText(text);

  const name = tidyName(cleanText(r.full_name, 120));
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
  const aiJobs = Array.isArray(r.jobs) ? r.jobs : [];
  const blocks = jobBlocks(text, aiJobs.map((j) => ({ company: j.company, start: parseMonth(j.start) })));
  for (const [ji, j] of aiJobs.entries()) {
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
    // and every skill our vocabulary finds in the job's own lines of the CV (the AI sometimes leaves them out)
    for (const c of skillsInText(blocks[ji])) if (!skills.includes(c)) skills.push(c);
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
export function computeSkillMonths(jobs) {
  const out = {};
  const all = new Set(jobs.flatMap((j) => j.skills));
  for (const s of all) out[s] = unionMonths(jobs.filter((j) => j.skills.includes(s)).map((j) => [j.start, j.end_used]));
  return out;
}

// Two CVs with the same jobs (company + start month) are the same CV, whatever the format.
export function cvSignature(p) {
  const jobs = (p.jobs || []).map((j) => `${normText(j.company).trim()}@${j.start}`).sort().join("|");
  return hashText(`${p.name_key}|${jobs}`);
}

// Gemini request body (generateContent) for a CV given as text, or as a file (scan/image -> OCR).
export function geminiProfileRequest({ text = null, fileBase64 = null, mime = null }) {
  const parts = [{ text: PROFILE_PROMPT }];
  if (text) parts.push({ text: "CV text:\n<<<\n" + String(text).slice(0, 30000) + "\n>>>" });
  if (fileBase64) parts.push({ inline_data: { mime_type: mime, data: fileBase64 } });
  return {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: PROFILE_SCHEMA },
  };
}

export const OCR_PROMPT = "This is a scanned CV. Write out all of its text exactly as printed, line by line, in reading order. Do not summarise, fix or add anything. If you cannot read it, answer exactly: UNREADABLE";

export function geminiOcrRequest(fileBase64, mime) {
  return {
    contents: [{ role: "user", parts: [{ text: OCR_PROMPT }, { inline_data: { mime_type: mime, data: fileBase64 } }] }],
    generationConfig: { temperature: 0 },
  };
}

