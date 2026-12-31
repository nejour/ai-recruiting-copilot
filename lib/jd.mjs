// Client call transcript -> job description.
// Gemini drafts the JD as JSON. Every requirement must carry a quote from the
// call; code checks the quote is really in the transcript, so the recruiter sees
// in Slack which requirements came from the client and which could not be found.

import { cleanText, escapeHtml, hashText } from "./util.mjs";
import { normText } from "./taxonomy.mjs";
import { makeRequirement, describeQuery } from "./search.mjs";

export const JD_PROMPT = `You are a recruiter at a remote-staffing agency. Turn this client call transcript into a job description (JSON).
Rules:
- Use only what the client said. Do not invent duties, tools, pay or benefits.
- If the client changes their mind, use their FINAL answer (e.g. "two years... actually three" -> 3).
- If the client says NOT to screen for something, put it in "not_required", never in must_haves or nice_to_haves.
- must_haves: things the client said are required. nice_to_haves: "nice to have", "bonus", "plus", "would help".
- Each requirement: "text" (short, for the JD), "term" (the skill/language/tool name only, e.g. "GoHighLevel", "Arabic", "Zendesk"),
  "kind" (skill | language | other), "min_years" (number, 0 if not given), "level" (native | fluent | any; languages only),
  "quote" (the client's exact words from the transcript that support it, 3-25 words, copied exactly).
- If the client accepts any one of several tools (e.g. "Zapier or Make, I don't care which"), make ONE requirement and write all of them in "term" joined by " or " (e.g. "Zapier or Make").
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
export const JD_SCHEMA = {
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

export function geminiJdRequest(transcript) {
  return {
    contents: [{ role: "user", parts: [{ text: JD_PROMPT + "\n\nTranscript:\n<<<\n" + String(transcript).slice(0, 40000) + "\n>>>" }] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: JD_SCHEMA },
  };
}

// Is the quote really in the transcript? Words are compared after cleaning, and
// at least 85% of the quote's words must appear in order within a short window.
export function quoteFound(quote, transcript) {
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

export function transcriptMeta(fileName, transcript) {
  const email = (String(transcript).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [])[0] || null;
  return { transcript_hash: hashText(normText(transcript)), client_email_in_text: email ? email.toLowerCase() : null, file_name: cleanText(fileName, 200) };
}

// raw: Gemini JSON. Returns the checked JD, its search requirements and warnings.
export function validateJd(raw, transcript) {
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

export function roleSlug(jd) {
  return (String(jd.client_company || "") + "-" + String(jd.title || "")).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

// ---------- the JD as text (Slack, portal, email) ----------
export function jdMarkdown(jd) {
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

export function jdHtml(jd) {
  const e = escapeHtml;
  const li = (a) => "<ul>" + a.map((x) => `<li>${e(typeof x === "string" ? x : x.text)}</li>`).join("") + "</ul>";
  return `<h2 style="margin:0 0 4px">${e(jd.title)}</h2><p style="color:#555;margin:0 0 12px">${e(jd.client_company || "")} · Remote${jd.employment ? " · " + e(jd.employment) : ""}</p>
<p>${e(jd.summary)}</p><h3>What you'll do</h3>${li(jd.responsibilities)}<h3>Must have</h3>${li(jd.must_haves)}
${jd.nice_to_haves.length ? `<h3>Nice to have</h3>${li(jd.nice_to_haves)}` : ""}
<p><b>Hours:</b> ${e(jd.hours || "—")}<br><b>Pay:</b> ${e(jd.pay || "—")}${jd.start_date ? `<br><b>Start:</b> ${e(jd.start_date)}` : ""}</p>`;
}

export function clientJdEmail(jd, settings) {
  const first = String(jd.client_contact || "").split(" ")[0] || "there";
  return {
    subject: `Job description for your review: ${jd.title}`,
    html: `<div style="font:15px/1.55 Arial,sans-serif;color:#1d2433;max-width:640px">
<p>Hi ${escapeHtml(first)},</p><p>Thanks for the call. Here is the job description we'll use to find your ${escapeHtml(jd.title)}. If anything is off, just reply and we'll fix it.</p>
<div style="border:1px solid #e2e6ee;border-radius:8px;padding:16px 18px;margin:14px 0">${jdHtml(jd)}</div>
<p>We'll come back with a shortlist shortly.</p><p>Best,<br>${escapeHtml(settings.recruiter_name || "Your recruiter")}<br>${escapeHtml(settings.agency_name || "")}</p></div>`,
  };
}
