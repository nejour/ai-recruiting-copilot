// Plain-English question -> requirements -> scored candidates.
// The AI only turns the question into requirements. Matching, years, scores and
// the 2-line reasons are computed here from stored CV facts, so every answer can
// be traced to a CV and the bot can never invent a person.

import { cleanText, geminiJson } from "./util.mjs";
import { SKILLS, LANGUAGES, LEVEL_RANK, LEVEL_WORDS, canonicalSkill, canonicalLanguage, normText, textHasPhrase } from "./taxonomy.mjs";

// ---------------------------------------------------------------- parsing
export const ASK_PROMPT = `You turn a recruiter's question about candidates into a list of requirements (JSON).
- One item per requirement. "term" = the words from the question, copied exactly (e.g. "GHL", "Salesforce CPQ", "Arabic").
- kind: "skill" (a tool, software, platform or job skill such as "executive assistant" or "customer success"), "language" (a spoken language), "place" (country/city/region), "total_experience" (years of work overall), "other".
- min_years: a number only if the question gives years for that item ("3+ years of GHL" -> 3; "10+ years" -> 10). Otherwise 0.
- level for languages: "native", "fluent" or "any". "speaks Arabic" -> "any".
- must: false only if the question says it is optional (nice to have, bonus, ideally, preferably). Otherwise true.
- Words that only name the kind of person ("developers", "people", "candidates", "someone", "media buyers") are NOT requirements, unless they name a skill.
- Never add a requirement that is not in the question.`;

export const ASK_SCHEMA = {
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

export function geminiAskRequest(question) {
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
export function canonicalPlace(term) {
  const t = normText(term).trim();
  if (REGIONS[t]) return REGIONS[t];
  const c = COUNTRIES.find((x) => normText(x).trim() === t || (t === "the philippines" && x === "Philippines") || (t === "uae" && x === "United Arab Emirates"));
  return c ? [c] : null;
}

// One requirement from (term, kind, years, level, must). Code decides the meaning, not the AI.
export function makeRequirement({ term, kind, min_years = 0, level = "any", must = true }) {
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

export function validateAiQuery(raw) {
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
export function understandQuestion(geminiResponse, question) {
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
export function parseQuestionRules(question) {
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

export function describeQuery(reqs) {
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
export function checkRequirement(r, c) {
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
export function scoreCandidate(reqs, c) {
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

export function reasonLines(result, c, { budgetMax = null } = {}) {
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

export function cvLabel(c) {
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
export function search(reqs, candidates, { mode = "ask", limit = 5, budgetMax = null } = {}) {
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
