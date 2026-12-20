// Outreach email sequence for an approved candidate.
// Written from templates + the facts that matched (no AI text reaches a candidate),
// so every sentence in an email can be traced to the CV and the approved JD.

import { escapeHtml, firstName, addMinutes } from "./util.mjs";

export const STAGES = {
  approved: "Outreach Approved", contacted: "Contacted", replied: "Replied", interviewing: "Interviewing",
  submitted: "Submitted to Client", placed: "Placed", no_response: "Closed - No Response", not_fit: "Closed - Not a Fit",
};
export const STAGE_ORDER = ["Shortlisted", STAGES.approved, STAGES.contacted, STAGES.replied, STAGES.interviewing, STAGES.submitted, STAGES.placed, STAGES.no_response, STAGES.not_fit];

// "GoHighLevel 4.5 yrs (FunnelForge Agency, 2022–now)" -> "4.5 years of GoHighLevel at FunnelForge Agency"
export function highlightPhrase(reason1) {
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
export function planOutreach({ role, cand, pipelineId, settings, now = new Date() }) {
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
